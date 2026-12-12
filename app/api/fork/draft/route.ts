import { NextResponse } from "next/server";
import { createDraft, DraftError } from "../../../../src/fork/draft/server";
import { readJson } from "../../../../src/fork/server/body";

// Makes a draft from slices a phone generated (src/fork/draft/NewDraft.tsx).
export async function POST(req: Request) {
  const read = await readJson(req);
  if (!read.ok) return read.res;
  try {
    const id = await createDraft(read.body as Record<string, unknown>);
    return NextResponse.json({ id });
  } catch (e) {
    if (e instanceof DraftError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
