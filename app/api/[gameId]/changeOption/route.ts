import { getFirestore } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import { canEditGame } from "../../../../server/util/fetch";
import { saveLine } from "../../../../src/fork/server/saveLine"; // ktn seam S17
import { settingRefused } from "../../../../src/fork/server/settingGuard"; // ktn seam S17
import { getFirestoreAdmin } from "../../../../src/util/server";

interface ChangeOptionData {
  option: string;
  value: any;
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

  const data = (await req.json()) as ChangeOptionData;

  // ktn seam S17: read and saved in one transaction, which can refuse it.
  const gameRef = db.collection("games").doc(gameId);
  const save = () => db.runTransaction(async (t) => {
    const game = await t.get(gameRef);

    if (!game.exists) {
      return new Response("Game not found", {
        status: 404,
      });
    }

    const refused = settingRefused(game.data()!);
    if (refused) {
      return refused;
    }

    t.update(gameRef, {
      [`options.${data.option}`]: data.value,
    });

    // TODO: Consider returning something else.
    return NextResponse.json({ success: true });
  });

  return saveLine(gameId)(save); // ktn seam S17
}
