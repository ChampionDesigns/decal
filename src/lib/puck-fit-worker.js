import { runFitStart } from './puck-fit-runner.js';

self.addEventListener('message', (event) => {
    runFitStart(event.data, (message) => self.postMessage(message));
});
