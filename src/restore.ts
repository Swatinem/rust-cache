import * as core from "@actions/core";

import { cleanTargetDir } from "./cleanup.js";
import { CacheConfig } from "./config.js";
import { getCacheMode, getCacheProvider, hasCachePermission, reportError } from "./utils.js";

process.on("uncaughtException", (e) => {
  core.error(e.message);
  if (e.stack) {
    core.error(e.stack);
  }
});

async function run() {
  const cacheProvider = await getCacheProvider();

  if (!cacheProvider.cache.isFeatureAvailable()) {
    setCacheHitOutput(false);
    return;
  }

  const canRead = hasCachePermission(cacheProvider, "read");
  const canWrite = hasCachePermission(cacheProvider, "write");
  if (!canRead && !canWrite) {
    core.info(`Cache restore skipped: the effective cache-mode '${getCacheMode()}' does not permit reads or writes.`);
    setCacheHitOutput(false);
    return;
  }

  try {
    var cacheOnFailure = core.getInput("cache-on-failure").toLowerCase();
    if (cacheOnFailure !== "true") {
      cacheOnFailure = "false";
    }
    var lookupOnly = core.getInput("lookup-only").toLowerCase() === "true";

    core.exportVariable("CACHE_ON_FAILURE", cacheOnFailure);
    core.exportVariable("CARGO_INCREMENTAL", 0);

    const config = await CacheConfig.new();
    config.printInfo(cacheProvider);
    core.info("");

    const key = config.cacheKey;
    if (!canRead) {
      core.info(`Cache restore skipped: the effective cache-mode '${getCacheMode()}' does not permit reads.`);
      config.saveState();
      setCacheHitOutput(false);
    } else {
      core.info(`... ${lookupOnly ? "Checking" : "Restoring"} cache ...`);
      // Pass a copy of cachePaths to avoid mutating the original array as reported by:
      // https://github.com/actions/toolkit/pull/1378
      // TODO: remove this once the underlying bug is fixed.
      const restoreKey = await cacheProvider.cache.restoreCache(config.cachePaths.slice(), key, [config.restoreKey], {
        lookupOnly,
      });
      if (restoreKey) {
        const match =
          restoreKey.localeCompare(key, undefined, {
            sensitivity: "accent",
          }) === 0;
        core.info(`${lookupOnly ? "Found" : "Restored from"} cache key "${restoreKey}" full match: ${match}.`);
        if (!match) {
          // pre-clean the target directory on cache mismatch
          for (const workspace of config.workspaces) {
            try {
              await cleanTargetDir(workspace.target, [], true);
            } catch {}
          }

          // We restored the cache but it is not a full match.
          config.saveState();
        }

        setCacheHitOutput(match);
      } else {
        core.info("No cache found.");
        config.saveState();

        setCacheHitOutput(false);
      }
    }
  } catch (e) {
    setCacheHitOutput(false);

    reportError(e);
  }
  process.exit();
}

function setCacheHitOutput(cacheHit: boolean): void {
  core.setOutput("cache-hit", cacheHit.toString());
}

run();
