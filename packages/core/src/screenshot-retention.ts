/**
 * How many days a bug report screenshot is kept (issue #266, owner decision). The web app reads screenshots only inside
 * this window, and the indexer job deletes rows older than it.
 */
export const SCREENSHOT_RETENTION_DAYS = 90
