/**
 * Fachada del subsistema de reportes y publicación (HU01 - T06 / HU08)
 */

const authorshipReport = require('./authorship-report');
const prNotifier = require('./pr-notifier');
const publicationLimits = require('./publication-limits');
const deliveryResult = require('./delivery-result');
const deliveryComment = require('./delivery-comment');
const statusCheck = require('./status-check');

module.exports = {
  ...authorshipReport,
  ...prNotifier,
  ...publicationLimits,
  ...deliveryResult,
  ...deliveryComment,
  ...statusCheck,
};
