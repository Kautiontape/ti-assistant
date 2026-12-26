import RestorePage from "../../../../src/fork/restore/RestorePage";

// The restore screen (docs/ktn/recovery.md). It loads nothing of the game itself,
// so it still opens when the game is missing from the database or /play is broken.
export default async function Page({ params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  return <RestorePage gameId={gameId} />;
}
