const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
/** Windows refuses to change a file at the moment another program has it open. */
export function patiently(act: () => void): void {
    for (let tries = 0; ; tries++) {
        try { return act() } catch (e) {
            if (!["EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "") || tries >= 9) throw e
            pause(100)
        }
    }
}
