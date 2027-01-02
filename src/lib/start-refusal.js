export const REQUEST_CODE = Object.freeze({
    espresso: 4, steam: 5, hotWater: 6, flush: 15, clean: 18, airPurge: 20, pistonPurge: 23, rinse: 26,
});

const REFUSAL_WORDS = Object.freeze({
    1: 'The group is still cold. Wait until it is warm. Then try again.',
    21: 'The pump is not ready. Wait a moment, then try again.',
    25: 'Fill the water tank first.',
    27: 'A descale is not finished. Finish it first.',
    101: 'A firmware update runs. Wait until it ends.',
    102: 'The machine still works. Wait until it stops.',
    103: 'The app still sends the profile. Wait a moment. Then try again.',
    106: 'The profile did not reach the machine completely. Load the profile again.',
    107: 'The heaters do not have power yet. Wait 5 seconds. Then try again.',
    204: 'A temperature sensor is faulty. Contact Decent support.',
    217: 'The machine has no mains power.',
    218: 'The pump reset did not complete. Put the machine to sleep and wake it. Then try again.',
    219: 'The pump needs service.',
    220: 'The front switch is off. Turn it on.',
    221: 'The pumps do not work. Turn the machine off at the back. Wait 10 seconds. Turn it on again, then press the front switch.',
});

export const refusalWords = (reason) => REFUSAL_WORDS[reason] ?? 'The machine cannot do this now.';

export const readRefusal = (result) => (result?.ok && Number.isInteger(result.data?.count) ? result.data : null);
