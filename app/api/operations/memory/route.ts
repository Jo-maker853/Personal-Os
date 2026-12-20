import { NextRequest, NextResponse } from 'next/server';
import { getOperationsStore } from '@/lib/operations/service';
import { MemoryCategory } from '@/lib/operations/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  try {
    const store = getOperationsStore();
    const url = new URL(req.url);
    const category = (url.searchParams.get('category') || undefined) as MemoryCategory | undefined;
    const search = url.searchParams.get('search') || undefined;

    const items = store.queryMemory(category, search);
    return NextResponse.json({ items });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const store = getOperationsStore();
    const body = await req.json();
    const { category, key, value, source, confidence, humanOverride } = body;

    if (!category || !key || !value) {
      return NextResponse.json({ error: 'category, key, and value are required' }, { status: 400 });
    }

    const item = store.upsertMemoryItem({
      category,
      key,
      value,
      source: source || 'OPERATOR_MANUAL',
      confidence: confidence ?? 1.0,
      humanOverride: Boolean(humanOverride),
    });

    return NextResponse.json({ success: true, item });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const store = getOperationsStore();
    const body = await req.json();
    const { id, newValue } = body;

    if (!id || newValue === undefined) {
      return NextResponse.json({ error: 'id and newValue are required' }, { status: 400 });
    }

    const item = store.overrideMemory(id, newValue);
    if (!item) {
      return NextResponse.json({ error: 'Memory item not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, item });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const store = getOperationsStore();
    const url = new URL(req.url);
    const id = url.searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }

    store.softDeleteMemory(id);
    return NextResponse.json({ success: true, message: `Memory item ${id} soft-deleted.` });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
