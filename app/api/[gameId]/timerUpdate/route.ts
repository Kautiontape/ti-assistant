import { getFirestore } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import {
  canEditGame,
  getTimersInTransaction,
} from "../../../../server/util/fetch";
import { saveLine } from "../../../../src/fork/server/saveLine"; // ktn seam S16
import { timersFromBefore } from "../../../../src/fork/server/savesModel"; // ktn seam S16
import { getFirestoreAdmin } from "../../../../src/util/server";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ gameId: string }> },
) {
  const { gameId } = await params;

  const canEdit = await canEditGame(gameId);
  if (!canEdit) {
    return new Response("Not authorized", {
      status: 403,
    });
  }

  const data = (await req.json()) as TimerUpdateData;

  const db = await getFirestoreAdmin();

  const timersRef = db.collection("timers").doc(gameId);

  try {
    const save = () => db.runTransaction(async (t) => { // ktn seam S16
      const timers = await getTimersInTransaction(timersRef, t);

      if (!data.timestamp) {
        return new Response("Missing info", {
          status: 422,
        });
      }

      // ktn seam S16: nor does a clock from before a restore (docs/ktn/recovery.md).
      if (timersFromBefore(timers, data.timers)) {
        return NextResponse.json(timers);
      }

      if ((timers.game ?? 0) > (data.timers.game ?? 0)) {
        return NextResponse.json(timers);
      }

      // Paused should be set elsewhere.
      delete data.timers.paused;

      t.update(timersRef, data.timers);
    });
    await saveLine(gameId)(save); // ktn seam S16
  } catch (e) {
    console.log("Transaction failed", e);
  }

  return NextResponse.json({ success: true });
}
