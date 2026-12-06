'use strict';
importScripts('./script.js');

self.onmessage = async ({ data }) => {
  try {
    const groups = await runJob(data, (scenario, rep, wait) => self.postMessage({ scenario, rep, wait }));
    self.postMessage({ groups });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
