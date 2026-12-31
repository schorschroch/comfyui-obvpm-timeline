// OBVPM sends one silent MP4 per sampling step. Keep playback outside the
// editor's redraw cycle and only follow the currently attached generation.
export function livePreview(root, api) {
    const panel = document.createElement("section");
    panel.style.cssText = "position:sticky;top:0;z-index:1;margin:0 12px;background:#162932";
    const label = document.createElement("small");
    const video = document.createElement("video");
    video.muted = video.loop = video.autoplay = video.playsInline = true;
    video.controls = true;
    video.style.cssText = "display:block;width:100%;max-height:250px;background:#080e13";
    panel.append(label,video);
    panel.hidden = true;
    root.prepend(panel);
    let id, segment;
    function receive({detail:d}) {
        if (!id || d?.prompt_id !== id || d.mime !== "video/mp4" || !d.image) return;
        label.textContent = "Live · Segment " + segment + " · Schritt " + d.step + " / " + d.total;
        video.src = "data:video/mp4;base64," + d.image;
        panel.hidden = false;
        video.play().catch(()=>{});
    }
    api.addEventListener("obvpm.h3.live",receive);
    function follow(run) {
        const step = run?.steps[run.done.length];
        const next = step && run.pending;
        if (next === id) return;
        id = next;
        segment = step ? step.index + 1 : null;
        panel.hidden = true;
        video.removeAttribute("src");
        video.load();
    }
    return {follow,dispose() {
        api.removeEventListener("obvpm.h3.live",receive);
        follow(null);
        panel.remove();
    }};
}
