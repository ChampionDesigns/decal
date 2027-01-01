const REFUSAL_WORDS = Object.freeze({
    21: 'The pump is not ready. Wait a moment, then try again.',
    25: 'Fill the water tank first.',
    27: 'A descale is not finished. Finish it first.',
    101: 'A firmware update runs. Wait until it ends.',
    102: 'The machine still works. Wait until it stops.',
    106: 'The profile did not reach the machine completely. Load the profile again.',
    204: 'A temperature sensor is faulty. Contact Decent support.',
    217: 'The machine has no mains power.',
    218: 'The pump needs service.',
    219: 'The pump needs service.',
    220: 'The front switch is off. Turn it on.',
});

export const refusalWords = (reason) => REFUSAL_WORDS[reason] ?? 'The machine cannot do this now.';

export const readRefusal = (result) => (result?.ok && Number.isInteger(result.data?.count) ? result.data : null);

export const isNewRefusal = (before, after) => Boolean(before && after) && before.count !== after.count;
