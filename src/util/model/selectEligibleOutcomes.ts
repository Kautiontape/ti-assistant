export class SelectEligibleOutcomesHandler implements Handler {
  constructor(
    public gameData: StoredGameData,
    public data: SelectEligibleOutcomesData
  ) {}

  validate(): boolean {
    return true;
  }

  getUpdates(): Record<string, any> {
    let updates: Record<string, any> = {
      [`state.paused`]: false,
      [`sequenceNum`]: "INCREMENT",
    };

    return updates;
  }

  getLogEntry(): ActionLogEntry<GameUpdateData> {
    return {
      timestampMillis: Date.now(),
      data: this.data,
    };
  }

  getActionLogAction(entry: ActionLogEntry<GameUpdateData>): ActionLogAction {
    if (entry.data.action === "SELECT_ELIGIBLE_OUTCOMES") {
      if (this.data.event.outcomes === "None") {
        return "REWIND_AND_DELETE";
      }
      // ktn seam S24: a changed choice keeps the cards recorded since the first one. Votes cast on the old outcomes still go.
      return this.gameData.state.votingStarted ? "REWIND_AND_REPLACE" : "REPLACE";
    }
    return "IGNORE";
  }
}
