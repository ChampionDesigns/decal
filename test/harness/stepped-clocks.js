export function steppedClocks({ wallAt = 1_800_000_000_000, monoAt = 1000 } = {}) {
    const realDateNow = Date.now;
    const ownPerfNow = Object.prototype.hasOwnProperty.call(performance, 'now');
    const realPerfNow = performance.now;
    let mono = monoAt;
    let offset = wallAt - monoAt;
    Date.now = () => mono + offset;
    performance.now = () => mono;
    return {
        advance(ms) { mono += ms; },
        stepWall(ms) { offset += ms; },
        wall() { return mono + offset; },
        mono() { return mono; },
        restore() {
            Date.now = realDateNow;
            if (ownPerfNow) performance.now = realPerfNow;
            else delete performance.now;
        },
    };
}
