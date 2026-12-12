import { Atkinson_Hyperlegible, IBM_Plex_Mono, Michroma } from "next/font/google";
import { PropsWithChildren, Suspense } from "react";
import "server-only";
import {
  getGameData,
  getGamePassword,
  getSession,
  getTimers,
  TIASession,
} from "../../../../server/util/fetch";
import DataInitializer from "../../../../src/context/DataWrapper";
import NoGame from "../../../../src/fork/play/NoGame";
import { getSessionIdFromCookie } from "../../../../src/util/server";
import { Optional } from "../../../../src/util/types/types";

const display = Michroma({ weight: "400", subsets: ["latin"], variable: "--play-display" });
const body = Atkinson_Hyperlegible({ weight: ["400", "700"], subsets: ["latin"], variable: "--play-body" });
const mono = IBM_Plex_Mono({ weight: ["500", "600"], subsets: ["latin"], variable: "--play-mono" });

// Same loading as upstream's game layout (app/[locale]/game/[gameId]/layout.tsx),
// without its sidebars. Keep in step with it when upstream changes how games load.
async function fetchGameData(gameId: string, sessionId: Optional<string>) {
  const [storedData, timers, password, session] = await Promise.all([
    getGameData(gameId, "games"),
    getTimers(gameId, "timers"),
    getGamePassword(gameId),
    sessionId ? getSession(sessionId) : Promise.resolve<Optional<TIASession>>(undefined),
  ]);
  storedData.timers = timers;
  storedData.gameId = gameId;
  if (password) {
    storedData.viewOnly = !session || !(session.games ?? []).includes(gameId);
  }
  return storedData;
}

// getGameData stands in an empty game for an id with no game; every created
// game has factions, so none means there's no such game.
async function GameOrMissing({ gameId, sessionId, children }: PropsWithChildren<{ gameId: string; sessionId: Optional<string> }>) {
  const data = fetchGameData(gameId, sessionId);
  if (Object.keys((await data).factions ?? {}).length === 0) return <NoGame gameId={gameId} />;
  return <DataInitializer gameId={gameId} data={data}>{children}</DataInitializer>;
}

export default async function PlayLayout({
  children,
  params,
}: LayoutProps<"/[locale]/play/[gameId]">) {
  const { gameId } = await params;
  const sessionId = await getSessionIdFromCookie();
  return (
    <div className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <Suspense fallback={<p style={{ padding: 24 }}>Loading the game…</p>}>
        <GameOrMissing gameId={gameId} sessionId={sessionId}>
          {children}
        </GameOrMissing>
      </Suspense>
    </div>
  );
}
