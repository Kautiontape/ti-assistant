"use client";

import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  Unsubscribe,
} from "firebase/firestore";
import { use, useEffect } from "react";
import DBConnection from "../../src/data/DBConnection";
import { ActionLog, Optional } from "../../src/util/types/types";
import { timersFromBefore } from "../fork/server/savesModel"; // ktn seam S15
import { DatabaseFnsContext } from "./contexts";

export default function DBListener({
  gameId,
  archive,
}: {
  gameId: string;
  archive: boolean;
}) {
  const databaseFns = use(DatabaseFnsContext);

  useEffect(() => {
    const db = DBConnection.get();

    const unlistenFns: Unsubscribe[] = [];
    // ktn seam S15: the server's log. The store holds updates back while a tap
    // is being saved, and a log held back isn't sent again.
    let serverLog: Optional<ActionLog>;
    let serverTimers: Optional<Timers>;

    // ktn seam S15: the time never goes back, and a phone is usually a little
    // ahead of the server. Whether the clock is paused is the server's to say.
    function withServerTimers(timers: Timers): Timers {
      if (!serverTimers) return timers;
      if (timersFromBefore(serverTimers, timers)) return serverTimers; // a restore put the clock back (docs/ktn/recovery.md)
      return (timers.game ?? 0) > (serverTimers.game ?? 0)
        ? { ...timers, paused: serverTimers.paused }
        : serverTimers;
    }

    const gameCollection = archive ? "archive" : "games";
    const timerCollection = archive ? "archiveTimers" : "timers";

    const actionLogQuery = query(
      collection(db, gameCollection, gameId, "actionLog"),
      orderBy("timestampMillis", "desc"),
      limit(10000),
    );
    unlistenFns.push(
      onSnapshot(actionLogQuery, (querySnapshot) => {
        const actionLog: ActionLog = [];
        querySnapshot.forEach((doc) => {
          const logEntry = doc.data() as ActionLogEntry<GameUpdateData>;
          delete logEntry.deleteAt;
          actionLog.push(logEntry);
        });
        serverLog = actionLog; // ktn seam S15

        databaseFns.update((storedData) => {
          storedData.actionLog = actionLog;
          return storedData;
        }, "SERVER");
      }),
    );

    unlistenFns.push(
      onSnapshot(doc(db, timerCollection, gameId), (doc) => {
        serverTimers = doc.data() as Timers;

        databaseFns.update((storedData) => {
          storedData.timers = withServerTimers(storedData.timers ?? {}); // ktn seam S15
          return storedData;
        }, "SERVER");
      }),
    );

    unlistenFns.push(
      onSnapshot(doc(db, gameCollection, gameId), (doc) => {
        // ktn seam S15: the game is gone from the database. The phone keeps what it
        // shows, and takes the game again once it is rebuilt (docs/ktn/recovery.md).
        const storedData = doc.data() as Optional<StoredGameData>;
        if (!storedData) return;

        databaseFns.update((oldData) => {
          const actionLog = serverLog ?? oldData.actionLog ?? []; // ktn seam S15
          const timers = withServerTimers(oldData.timers ?? {}); // ktn seam S15
          const newData = structuredClone(storedData);
          newData.actionLog = actionLog;
          newData.timers = timers;
          return newData;
        }, "SERVER");
      }),
    );
    return () => {
      for (const unlistenFn of unlistenFns) {
        unlistenFn();
      }
    };
  }, [archive, gameId]);

  return null;
}
