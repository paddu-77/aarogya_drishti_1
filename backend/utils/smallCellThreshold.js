const configuredThreshold = Number(process.env.SMALL_CELL_THRESHOLD === undefined ? 5 : process.env.SMALL_CELL_THRESHOLD);

module.exports = Number.isSafeInteger(configuredThreshold) && configuredThreshold >= 5
  ? configuredThreshold
  : 5;
