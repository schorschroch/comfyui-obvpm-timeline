# Geiru protection for Timeline joins

Open [P10 Timeline Director](../workflows/H3_obvpm_P10_TimelineDirector.json) after restarting ComfyUI and reloading the browser. See the [installation notes](../README.md#installation) and install [Geiru Context Suite](https://github.com/roycho87/geiru_context_suite) for protected runs. The integration uses internal adapter functions tested with version 1.1.56.

1. Generate a clip and add it to the Timeline, or use an existing take with a matching .mctx.safetensors file.
2. Select Extend. Expand Geiru below the next-run row and choose Geiru Default. P10 starts with Custom. Select Original to disable protection.
3. Leave Keystone on Auto for the first compatible take up to and including the pinned clip. To change scenes, select a specific take from the dropdown. The selection follows the clip path across timeline moves. It uses the first single-frame latent after any hidden head context, independent of timeline cuts.
4. Run and review the result before adding it. For a comparison, repeat with Original using the same source, cut, prompt and seed.

Custom exposes Keystone Attention (10 by default, 1 disables it), Context Noise (0 to 1), linear/ease/ethanfel fades, head chunks (0 for auto) and optional attention blocks (blank uses lighting blocks). Settings travel with the workflow. Removing a manually chosen reference requires selecting another clip or Auto.

## Scope and timing

Workflows without a scope setting keep **Extend only**. Select **All masked joins** for the v002 behavior. The wiring stays the same. Generate, pixel fallback, guide-only arrivals and joint upscale bypass protection. A protected join needs native takes, the adapter and a matching reference resolution.

- **Prepend** uses the destination by default. A temporary reference at the back keeps the beginning free for generation. The sampler removes the extra token before decode.
- **Bridge** protects the departure and reverses the noise fade on the arrival. **Loop** uses this same path from the last clip to the first. Only fully locked samples are restored. The Timeline controls the soft arrival region.
- **Capstone** in Custom uses the last single-frame latent inside the reference take, excluding hidden tail context. It adds a rear reference for Extend and Bridge, and replaces the temporary rear Keystone for Prepend. Choose a take with at least two single-frame positions.
- **Front Late Lock** shows the original departure for the specified number of sampling steps before showing Keystone. **Back Late Lock** delays the rear reference. Zero starts immediately. Keep delays below the number of sampling steps or the reference will never appear.

Geiru Default leaves Capstone off and both delays at zero. Select Original to disable protection.

## Wiring

The Timeline sends a temporary reference with the pin. Apply Pins separates it from the serialized recipe. H3 Timeline Geiru Protection takes the applied latent, resolved pins and generation model, and sends both outputs to the sampler group. H3 Timeline Geiru Restore takes the same pins and the group's denoised output before **both** decode and save. This step restores held video samples even when the sampler returns its x0 callback result. Keep both nodes in the generation group.

## Advanced Timeline wiring (v003)

Connect the fifth Timeline output `geiru` to both Geiru Protection and Geiru Upscale. Expose the generation sampler's first output as `sampled` and connect it to Geiru Restore alongside the denoised output. This preserves partial Director previews. Route the original joint result through the lazy `original` input on Geiru Upscale, supplying the spatially upscaled latent, joint and clip models, conditioning, engine, seed and refinement amount to the other inputs.

### Clip settings

New native takes store a versioned Geiru record in the .mctx.safetensors header. Pick a take in the Geiru panel and press **Load Geiru** to restore its panel settings. Check the reference if you have moved clips. The record excludes Director commands. Model selection and the upscale LoRA widgets stay under workflow control. Older takes remain usable without a record.

### Upscale

* **OBVPM Joint** keeps the original sampling path and is the default.
* **Joint + Geiru** keeps shared seams and supports loops. It adds a temporary rear reference for each protected window. The joint has no held head for front protection, attention or context noise.
* **Geiru Clip Upscale** redraws each clip with its prompt and context, then rejoins video and audio. For wraparound loops or cuts off the latent grid use Joint + Geiru.

**From clips** uses saved settings and falls back to the panel for older clips. If a recorded reference is missing from the segment, the first take in that segment is used. **Override** applies the panel to the whole segment. **Off** disables protection. Set an optional LoRA on Geiru Upscale. With 10 steps and refinement 0.3 the redraw covers steps 8–10. Choose `all` or a range such as `8-10` that overlaps the redraw.

### Long generation

Clear all pins, choose Generate and set a duration longer than one window. Start with **Hybrid Windows**, 124 frames per window, 39 frames overlap and switch step 6 for an eight-step sampler. Keep the seed fixed.

For manual review choose **Window Director** and a unique run name. Use **Start / Re-roll** to preview and **Approve & next** to advance. To resume, use the same name and generation settings and click **Refresh**. Select a thumbnail before **Replace** or **Rewind**. Rewind discards later windows. Finish with **Blend all**. Use these buttons instead of the regular Run button in Director mode. Return to Standard before using pins.

## Continuity checks (v004)

Enable **Cut check** in the Geiru panel for Standard generation. The check works with Original too. A Bridge compares the last single-frame latent of the departure window with the first of the destination before sampling. The panel warns at RMS distance 0.65 or higher. This is a heuristic calibrated on the boat clips. A warning does not block generation.

For Bridge and Extend the save node checks delivered frames after trimming. It compares successive RGB frames at 96 × 64 and flags mean absolute changes of at least 20 on a 0–255 scale and at least four times the clip median. The timestamp is the first changed frame relative to the delivered clip. Flashes and fast motion can trigger false positives. A gradual transition can pass undetected. The sidecar header stores the measurements under `obvpm_continuity`.

Use normal Run for one take. To repeat automatically, select **Max retries** (1–5 additional takes) and click **Run with retries**. Keep the workflow open and connected. This uses the v004 graph with a single generation save node and a fixed SeedNode driving RandomNoise. The series snapshots the generation settings, submits the save branch, and increments the seed by one after each flagged take. Every take is saved separately. The original seed widget stays unchanged. Stop retries cancels future submissions only. Errors, a missing report, or a take without a detected cut stop the series. Review the saved take before adding it.

## Local checks

Run Python unittest discovery from the pack directory with the ComfyUI Python environment. The installed-suite test uses small CPU tensors and a test model. The panel test uses Node.js and jsdom. The existing wheel test needs linkedom.
