/** How a send failed. 'rejected' and 'retry': surely not sent. 'later': surely not sent, wait until `until` (ms)
    and don't count the try. 'unknown': may have been sent, so it is never sent again automatically. */
export class SendError extends Error {
  constructor(outcome, message, until = null) { super(message); this.outcome = outcome; this.until = until; }
}
