package dev.nikita.tgvoice.client;

import net.minecraft.client.KeyMapping;
import net.minecraft.resources.Identifier;

/** Shared key-mapping categories for the video-note controls. */
final class VideoNoteKeyCategories {
    static final KeyMapping.Category VIDEO_NOTES = KeyMapping.Category.register(
            Identifier.fromNamespaceAndPath("tgvoice", "video_notes")
    );

    private VideoNoteKeyCategories() {}
}
