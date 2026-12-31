export function configureReview(run, plan) {
    const {check=true, retries=2, reviewEvery=0} = plan;
    if (!Number.isInteger(retries) || retries < 0 || retries > 5 ||
        ![0,1,5].includes(Number(reviewEvery))) throw Error("0–5 Wiederholungen und gültiges Prüfintervall wählen.");
    if (check && (!["Custom","Geiru Default"].includes(run.geiru.preset) ||
        (run.geiru.windows && run.geiru.windows !== "Standard")))
        throw Error("Für die Schnittprüfung Geiru Custom oder Geiru Default und Standard-Fenster wählen.");
    run.quality = {check, retries, reviewEvery:Number(reviewEvery)};
    run.geiru.cut_check = check ? "On" : "Off";
    run.geiru.retries = 0;
    run.takes ??= [];
}

export function inspectTake(run, clip, meta) {
    const pos = run.done.length;
    const step = run.steps[pos];
    const attempts = run.takes[pos] ??= [];
    let report;
    const check = run.quality.check && run.lines.length > 0;
    if (check) {
        try { report = JSON.parse(meta.obvpm_continuity); }
        catch { report = null; }
    }
    const valid = report?.stage === "cuts" && Array.isArray(report.cuts) &&
        !report.insufficient && report.frames >= 2;
    const verdict = !check ? "unchecked" : !valid ? "missing" : report.cuts.length ? "cut" : "clean";
    const take = {clip, hash:meta.self_id, seed:step.seed, verdict,
        cuts:valid ? report.cuts.map(c => c.seconds) : [], peak:valid ? report.peak : null};
    attempts.push(take);
    run.pending = null;
    if (verdict === "cut" && attempts.length <= run.quality.retries) {
        nextSeed(run);
        return "retry";
    }
    if (verdict === "cut" || verdict === "missing" ||
        (run.quality.reviewEvery && (pos+1) % run.quality.reviewEvery === 0)) {
        run.review = true;
        return "review";
    }
    return "accept";
}

export function nextSeed(run) {
    const step = run.steps[run.done.length];
    step.seed = step.seed === Number.MAX_SAFE_INTEGER ? 0 : step.seed + 1;
    run.review = false;
}

export function acceptTake(run, take, manual=false) {
    if (run.quality) {
        take.accepted = manual ? "manual" : "auto";
        run.steps[run.done.length].seed = take.seed;
        run.review = false;
    }
    run.hash = take.hash;
    run.lines.push(take.clip);
    run.done.push(take.clip);
    run.pending = null;
}

export function forkRun(original, pos, id) {
    if (original.pending || !Number.isInteger(pos) || pos < 0 ||
        pos > original.done.length || pos >= original.steps.length)
        throw Error("Kein gültiger Variantenstart.");
    const run = structuredClone(original);
    run.id = id;
    run.parent = original.id;
    delete run.delivery;
    run.draft = true;
    run.review = false;
    run.lines.length -= run.done.length - pos;
    run.done.length = pos;
    run.takes = (run.takes ?? []).slice(0,pos);
    run.hash = pos ? run.takes[pos-1]?.find(t => t.accepted)?.hash : run.initialHash;
    if (!run.lines.includes(run.geiru.reference)) run.geiru.reference = "";
    return run;
}
