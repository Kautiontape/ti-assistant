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
        const storedTimers = doc.data() as Timers;

        databaseFns.update((storedData) => {
          if ((storedData.timers?.game ?? 0) > (storedTimers.game ?? 0)) {
            return storedData;
          }
          storedData.timers = storedTimers;
          return storedData;
        }, "SERVER");
      }),
    );

    unlistenFns.push(
      onSnapshot(doc(db, gameCollection, gameId), (doc) => {
        const storedData = doc.data() as StoredGameData;

        databaseFns.update((oldData) => {
          const actionLog = serverLog ?? oldData.actionLog ?? []; // ktn seam S15
          const timers = oldData.timers ?? {};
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
