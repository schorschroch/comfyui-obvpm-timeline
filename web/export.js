// A POST starts (or rejoins) one job. Only short status requests wait on HTTP.
export async function exportCut(api, options, id = crypto.randomUUID(),
    stopped = () => false, sleep = ms => new Promise(resolve => setTimeout(resolve,ms))) {
    const url = "/obvpm/h3/export";
    let polling = false, failures = 0;
    while (!stopped()) {
        let response, result;
        try {
            response = await api.fetchApi(polling ? url + "/" + id : url, polling ?
                {cache:"no-store"} : {method:"POST",headers:{"Content-Type":"application/json"},
                    body:JSON.stringify({...options,export_job:id})});
            if ([502,503,504].includes(response.status)) throw Error("HTTP " + response.status);
            result = await response.json();
        } catch (error) {
            if (++failures > 5) throw Error("Export connection interrupted: " + error.message);
            await sleep(2000 * failures);
            continue;
        }
        if (result?.error || !response.ok || (!result?.pending && !result?.path)) {
            const error = Error(result?.error || "Export unavailable (HTTP " + response.status + ")");
            error.exportFailed = true;
            throw error;
        }
        if (result.path) return result;
        failures = 0;
        polling = true;
        await sleep(2000);
    }
}
