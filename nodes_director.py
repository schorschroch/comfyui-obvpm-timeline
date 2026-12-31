"""Compatibility node for existing P6–P9 graphs with a separate plan widget."""


class H3SequenceDirector:
    CATEGORY = "obvpm/h3"
    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("plan_json",)
    FUNCTION = "execute"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"plan": ("STRING", {"multiline": True, "default": "{}"})}}

    def execute(self, plan):
        return (plan,)
