"use client";
import { useEffect, useState } from "react";
import { browserPlatform } from "@/lib/control-actions";
export function RemoteConnectionInfo() {
  const [client, setClient] = useState({ platform: "Detecting…", transport: "Checking…", loopback: false });
  useEffect(() => {
    // Browser capability detection must happen after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setClient({ platform: browserPlatform(navigator.userAgent), transport: location.protocol === "https:" ? "HTTPS" : "HTTP", loopback: ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) });
  }, []);
  return <section className="remote-connection-info" aria-label="Remote connection capabilities"><div><p className="mission-eyebrow">CONNECTED WITH INTENT</p><h1>Your devices. Clear boundaries.</h1><p>Use this browser to request control of the Windows server host. Start a bounded session in Device access above.</p></div><div className="remote-capability-grid"><div><span>THIS CONTROLLER</span><strong>{client.platform}</strong><small>Detected from browser; no native agent installed</small></div><div><span>CONNECTION</span><strong>{client.transport}{client.loopback ? " · same computer" : " · remote address"}</strong><small>Request / response controls and screenshots</small></div><div><span>INPUT DELIVERY</span><strong>One request at a time</strong><small>No automatic replay of device actions</small></div></div><details><summary>Connection setup & platform limits</summary><p>{client.loopback ? "A localhost or 127.0.0.1 QR code only opens on this computer. For a phone, use an authenticated HTTPS tunnel and complete host-side device pairing. LAN listening is disabled by default." : "Remote input requires a paired controller with computer-control permission as well as the temporary device session. A tunnel login alone does not grant native control."}</p><p>Windows input remains subject to UAC and integrity restrictions. Android needs a native companion and fresh capture consent. iPhone and iPad capture APIs do not provide general input control to this web app. macOS and Linux native control are not implemented here.</p><p>Live video, WebRTC transport, TURN relay and arbitrary device discovery are not installed. Host response time in the session bar measures HTTP latency, not video or input latency.</p></details></section>;
}
