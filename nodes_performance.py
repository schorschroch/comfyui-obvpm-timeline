"""Small API graph helpers. Comfy owns the cache and invalidates each H3 input."""
from .nodes_assemble import H3Timeline


class H3DirectorLength:
    CATEGORY = "obvpm/Director"
    FUNCTION = "frames"
    RETURN_TYPES = ("INT",)

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"seconds": ("FLOAT", {"min": 0.2, "max": 150.0}),
                             "masked": ("BOOLEAN",)}}

    def frames(self, seconds, masked):
        return (H3Timeline._run_length(seconds, masked),)


class H3DirectorSelect:
    """Force all encodes upstream of sampling. Forward just the active pair."""
    CATEGORY = "obvpm/Director"
    FUNCTION = "select"
    RETURN_TYPES = ("CONDITIONING", "LATENT")

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"conditioning": ("CONDITIONING",), "latent": ("LATENT",),
                             "active": ("BOOLEAN",)},
                "optional": {"previous": ("CONDITIONING",), "prior": ("LATENT",),
                             "planned": ("INT",), "actual": ("INT",)}}

    def select(self, conditioning, latent, active, previous=None, prior=None,
               planned=None, actual=None):
        if planned != actual:
            raise ValueError("Timeline length changed. Disable Director pre-encoding.")
        if active or previous is None:
            return conditioning, latent
        return previous, prior
