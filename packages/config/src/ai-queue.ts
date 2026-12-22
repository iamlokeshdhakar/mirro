// What the API, the worker and the realtime service agree on about AI jobs.

export const AI_QUEUE = "ai-jobs";
/** Redis channel on which the worker says that a job changed. */
export const AI_NOTICES = "mirro:ai-jobs";

export interface AiNotice {
  boardId: string;
  jobId: string;
  status: string;
}

/** How a job is put on the queue. The row's id is also the queue's id, so a job can't be there twice. */
export const aiJobOptions = (jobId: string) => ({
  jobId,
  // Waits 2, 4, then 8 seconds. Each attempt asks the next model of AI_MODEL. The worker stops early on errors that a retry can't fix.
  attempts: 4,
  backoff: { type: "exponential", delay: 2_000 },
  removeOnComplete: { age: 3_600 },
  removeOnFail: { age: 86_400 },
});
