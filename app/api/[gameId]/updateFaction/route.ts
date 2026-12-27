import { getFirestore } from "firebase-admin/firestore";
import {
  canEditGame,
  getGameDataInTransaction,
} from "../../../../server/util/fetch";
import { saveLine } from "../../../../src/fork/server/saveLine"; // ktn seam S17
import { settingRefused } from "../../../../src/fork/server/settingGuard"; // ktn seam S17
import { Optional } from "../../../../src/util/types/types";
import { NextResponse } from "next/server";
import { getFirestoreAdmin } from "../../../../src/util/server";

interface UpdateFactionData {
  factionId: FactionId;
  playerName?: string;
  color?: string;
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

  const gameRef = db.collection("games").doc(gameId);

  const data = (await req.json()) as UpdateFactionData;

  // ktn seam S17: the name is saved in the transaction too, and both can be refused.
  const save = () => db.runTransaction(async (t) => {
    const gameData = await getGameDataInTransaction(gameRef, t);

    const refused = settingRefused(gameData, data.factionId);
    if (refused) {
      return refused;
    }

    if (data.playerName) {
      t.update(gameRef, {
        [`factions.${data.factionId}.playerName`]: data.playerName,
      });
      return false;
    }

    const factionColor = gameData.factions[data.factionId]?.color;
    if (!factionColor) {
      throw new Error("Invalid factionId");
    }

    // Faction is already correct, no change required.
    if (factionColor === data.color) {
      return false;
    }

    const updates = {
      [`factions.${data.factionId}.color`]: data.color,
    };

    // Check if another faction has this color.
    let factionToSwap: Optional<FactionId>;
    for (const faction of Object.values(gameData.factions)) {
      if (faction.color === data.color) {
        factionToSwap = faction.id;
        break;
      }
    }

    if (factionToSwap) {
      updates[`factions.${factionToSwap}.color`] = factionColor;
    }

    t.update(gameRef, updates);

    return false;
  });
  const refused = await saveLine(gameId)(save); // ktn seam S17

  return refused || NextResponse.json({});
}
