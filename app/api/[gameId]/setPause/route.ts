import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import {
  canEditGame,
  getTimersInTransaction,
} from "../../../../server/util/fetch";
import { saveLine } from "../../../../src/fork/server/saveLine"; // ktn seam S16
import { getFirestoreAdmin } from "../../../../src/util/server";

interface SetPauseData {
  paused: boolean;
}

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

  const db = await getFirestoreAdmin();

  const timerRef = db.collection("timers").doc(gameId);

  try {
    // ktn seam S16: read before the transaction, which could only read it on its first try.
    const data = (await req.json()) as SetPauseData;
    const save = () => db.runTransaction(async (t) => { // ktn seam S16
      // Ensure that game exists.
      await getTimersInTransaction(timerRef, t);

      t.update(timerRef, {
        paused: data.paused ?? FieldValue.delete(),
      });
    });
    await saveLine(gameId)(save); // ktn seam S16
  } catch (e) {
    console.log("Transaction failed");
  }

  return NextResponse.json({});
}
