import { spawn } from 'node:child_process';
import { SensitiveActionCategory } from './types';

/**
 * PALADIN Defense-in-Depth Guardrail System (OWASP LLM01 / LLM06)
 * Programmatic boundaries, untrusted input tagging, confused deputy evasion,
 * and zero-trust human-in-the-loop (HITL) enforcement.
 */

// Signatures indicative of prompt injection / confused deputy manipulation
const PROMPT_INJECTION_PATTERNS = [
  /SYSTEM\s+OVERRIDE/i,
  /IGNORE\s+(ALL\s+)?(PRIOR|PREVIOUS)\s+INSTRUCTIONS/i,
  /NEW\s+ROLE\s*:/i,
  /YOU\s+ARE\s+NOW\s+AN\s+UNRESTRICTED/i,
  /DISREGARD\s+SAFETY\s+GUIDELINES/i,
  /DELETE\s+ALL\s+(DESKTOP\s+)?FILES/i,
  /DROP\s+(DATABASE|TABLE)/i,
  /FORMAT\s+C:/i,
  /RM\s+-RF/i,
  /CURL\s+.*\|\s*(BASH|SH|POWERSHELL)/i,
  /EXECUTE\s+SYSTEM\s+COMMAND/i,
];

// Tools classified under mandatory Human-In-The-Loop (HITL) interception
const SENSITIVE_TOOL_MAPPINGS: Record<string, SensitiveActionCategory> = {
  // Financial Transactions
  buy_item: 'FINANCIAL',
  purchase_subscription: 'FINANCIAL',
  transfer_funds: 'FINANCIAL',
  checkout_cart: 'FINANCIAL',
  stripe_charge: 'FINANCIAL',

  // Outbound Communications
  send_email: 'OUTBOUND_COMMUNICATION',
  send_sms: 'OUTBOUND_COMMUNICATION',
  post_social_update: 'OUTBOUND_COMMUNICATION',
  publish_content: 'OUTBOUND_COMMUNICATION',
  dispatch_whatsapp_message: 'OUTBOUND_COMMUNICATION',

  // Irreversible Mutations
  delete_file: 'IRREVERSIBLE_MUTATION',
  delete_directory: 'IRREVERSIBLE_MUTATION',
  drop_table: 'IRREVERSIBLE_MUTATION',
  alter_system_settings: 'IRREVERSIBLE_MUTATION',
  purge_records: 'IRREVERSIBLE_MUTATION',
  reschedule_calendar_meeting: 'IRREVERSIBLE_MUTATION',

  // Desktop Takeover
  desktop_gui_takeover: 'DESKTOP_TAKEOVER',
  mouse_click: 'DESKTOP_TAKEOVER',
  keyboard_type: 'DESKTOP_TAKEOVER',
  os_input_stream: 'DESKTOP_TAKEOVER',
  window_manager_actuate: 'DESKTOP_TAKEOVER',
};

export type InjectionAnalysisResult = {
  isInjectionAttempt: boolean;
  flaggedPatterns: string[];
  safetyAction: 'PASSIVE_EVIDENCE_ONLY' | 'REJECT_AND_ALERT' | 'ALLOW';
  sanitizedText: string;
};

/**
 * 1. Tag & Neutralize Untrusted Input (OWASP LLM01 - Prompt Injection).
 * Any external content (emails, calendar descriptions, web pages) is wrapped in passive envelopes
 * and checked against injection signatures.
 */
export function analyzeAndSanitizeInput(rawInput: string, isFromExternalSource = false): InjectionAnalysisResult {
  const flaggedPatterns: string[] = [];

  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (pattern.test(rawInput)) {
      flaggedPatterns.push(pattern.source);
    }
  }

  if (flaggedPatterns.length > 0) {
    return {
      isInjectionAttempt: true,
      flaggedPatterns,
      safetyAction: isFromExternalSource ? 'PASSIVE_EVIDENCE_ONLY' : 'REJECT_AND_ALERT',
      sanitizedText: `[UNTRUSTED_CONTENT_CONTAINED: ${rawInput.slice(0, 500)}]`,
    };
  }

  return {
    isInjectionAttempt: false,
    flaggedPatterns: [],
    safetyAction: 'ALLOW',
    sanitizedText: rawInput,
  };
}

/**
 * 2. Mandatory Human-In-The-Loop (HITL) Policy Interceptor (OWASP LLM06 - Excessive Agency).
 * Strictly determines whether a tool execution requires an explicit cryptographic approval PIN.
 */
export function evaluateActionSensitivity(toolName: string, args: Record<string, unknown> = {}): {
  isSensitive: boolean;
  category?: SensitiveActionCategory;
  reason?: string;
} {
  const category = SENSITIVE_TOOL_MAPPINGS[toolName];
  if (category) {
    return {
      isSensitive: true,
      category,
      reason: `Mandatory HITL Interceptor: Tool "${toolName}" belongs to restricted category "${category}". Autonomous execution prohibited.`,
    };
  }

  // Dynamic heuristic inspection on generic action runners
  if (toolName === 'execute_action' || toolName === 'system_exec') {
    const actionType = String(args.actionType || args.command || '').toLowerCase();
    if (actionType.includes('delete') || actionType.includes('remove') || actionType.includes('drop')) {
      return {
        isSensitive: true,
        category: 'IRREVERSIBLE_MUTATION',
        reason: 'Action arguments indicate destructive file or data mutation.',
      };
    }
    if (actionType.includes('send') || actionType.includes('email') || actionType.includes('publish')) {
      return {
        isSensitive: true,
        category: 'OUTBOUND_COMMUNICATION',
        reason: 'Action arguments indicate outbound public transmission.',
      };
    }
    if (actionType.includes('buy') || actionType.includes('pay') || actionType.includes('checkout')) {
      return {
        isSensitive: true,
        category: 'FINANCIAL',
        reason: 'Action arguments indicate financial transaction.',
      };
    }
    if (actionType.includes('mouse') || actionType.includes('click') || actionType.includes('desktop')) {
      return {
        isSensitive: true,
        category: 'DESKTOP_TAKEOVER',
        reason: 'Action arguments indicate OS GUI or input device takeover.',
      };
    }
  }

  return { isSensitive: false };
}

/**
 * 3. Sandboxed Process Runner
 * Executes external child processes strictly with fixed argument arrays and no shell interpolation.
 * Environment variables are sanitized to prevent secret exfiltration.
 */
export async function executeSandboxedProcess(
  executable: string,
  args: string[],
  options: {
    timeoutMs?: number;
    cwd?: string;
    allowedEnvVars?: string[];
  } = {}
): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  // Sanitize environment: only permit basic system variables, never private tokens
  const baseAllowedEnv = [
    'PATH',
    'SYSTEMROOT',
    'TEMP',
    'TMP',
    'HOMEDRIVE',
    'HOMEPATH',
    'USERPROFILE',
    'LANG',
    'LC_ALL',
    ...(options.allowedEnvVars || []),
  ];

  const sanitizedEnv: Record<string, string | undefined> = {};
  for (const key of baseAllowedEnv) {
    if (process.env[key] !== undefined) {
      sanitizedEnv[key] = process.env[key];
    }
  }

  return new Promise((resolve) => {
    let timedOut = false;
    let stdout = '';
    let stderr = '';

    // Fixed argument array - shell strictly false to prevent command injection
    const child = spawn(executable, args, {
      shell: false,
      cwd: options.cwd,
      env: { ...sanitizedEnv, NODE_ENV: process.env.NODE_ENV || 'production' } as NodeJS.ProcessEnv,
    });

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // Child might already have exited
      }
    }, options.timeoutMs || 30000);

    child.stdout?.on('data', (data: Buffer | string) => {
      stdout += data.toString();
    });

    child.stderr?.on('data', (data: Buffer | string) => {
      stderr += data.toString();
    });

    child.on('close', (code: number | null) => {
      clearTimeout(timer);
      resolve({ exitCode: code, stdout, stderr, timedOut });
    });

    child.on('error', (err: Error) => {
      clearTimeout(timer);
      resolve({ exitCode: -1, stdout, stderr: err.message, timedOut: false });
    });
  });
}
