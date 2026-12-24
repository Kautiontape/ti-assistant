// Upstream's changeOption and updateFaction catch their own errors and answer undefined, so a
// save that failed looks like one that worked. This throws instead, for a screen that says which.
export async function saved(job: Promise<unknown>) {
  if ((await job) === undefined) throw new Error("not saved");
}
