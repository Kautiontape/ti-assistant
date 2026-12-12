import { NextResponse } from "next/server";
import { readJson } from "../../../../src/fork/server/body";
import { createTfDraft, TfDraftError } from "../../../../src/fork/tfdraft/server";

// Makes a Twilight's Fall draft from slices a phone generated (src/fork/tfdraft/NewTfDraft.tsx).
export async function POST(req: Request) {
  const read = await readJson(req);
  if (!read.ok) return read.res;
  try {
    const id = await createTfDraft(read.body as Record<string, unknown>);
    return NextResponse.json({ id });
  } catch (e) {
    if (e instanceof TfDraftError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
