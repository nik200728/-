package dev.nikita.tgvoice.client;

import com.mojang.blaze3d.platform.InputConstants;
import dev.nikita.tgvoice.network.VideoNotePayload;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.Component;
import org.lwjgl.glfw.GLFW;

/** Hold V to capture a webcam video note; release V to send it. */
public final class VideoNoteCaptureController {
    private static final KeyMapping CAPTURE_KEY = KeyMappingHelper.registerKeyMapping(new KeyMapping(
            "key.tgvoice.capture_video_note",
            InputConstants.Type.KEYSYM,
            GLFW.GLFW_KEY_V,
            VideoNoteKeyCategories.VIDEO_NOTES
    ));

    private static final VideoNoteCaptureController INSTANCE = new VideoNoteCaptureController();

    private WebcamCaptureService camera;
    private VideoNoteRecorder recorder;
    private boolean recording;
    private boolean keyWasDown;
    private boolean registered;

    private VideoNoteCaptureController() {}

    public static void register() {
        if (INSTANCE.registered) return;
        INSTANCE.registered = true;
        ClientTickEvents.END_CLIENT_TICK.register(INSTANCE::tick);
    }

    /** Keeps the default video shortcut usable when Plasmo Voice also uses V. */
    public static void avoidPlasmoSettingsConflict() {
        KeyMapping settingsKey = KeyMapping.get("key.plasmovoice.settings");
        if (settingsKey != null && settingsKey.same(CAPTURE_KEY)) {
            settingsKey.setKey(InputConstants.Type.KEYSYM.getOrCreate(GLFW.GLFW_KEY_F9));
            KeyMapping.resetMapping();
        }
    }

    /** Stops an active recording during client shutdown so the camera is released. */
    public static void shutdown() {
        INSTANCE.cancel();
        INSTANCE.keyWasDown = false;
    }

    private void tick(Minecraft client) {
        boolean keyDown = CAPTURE_KEY.isDown();

        if (client.screen != null || client.player == null) {
            if (recording) cancel();
            keyWasDown = keyDown;
            return;
        }

        if (keyDown) {
            if (!keyWasDown && !recording) start(client);
        } else if (recording) {
            stopAndSend(client);
        }

        keyWasDown = keyDown;
    }

    private void start(Minecraft client) {
        try {
            camera = new WebcamCaptureService();
            recorder = new VideoNoteRecorder(camera);
            recorder.start();
            recording = true;
            showMessage(client, "Video note recording… release V to send");
        } catch (Exception exception) {
            closeRecorder();
            showMessage(client, "Webcam unavailable: " + safeMessage(exception));
        }
    }

    private void stopAndSend(Minecraft client) {
        VideoNoteRecorder current = recorder;
        recording = false;
        try {
            if (current == null) return;
            VideoNotePayload payload = current.stop(client.player.getUUID(), client.player.getGameProfile().name());
            ClientPlayNetworking.send(payload);

            String failure = current.failure();
            if (failure == null || failure.isBlank()) {
                showMessage(client, "Video note sent");
            } else {
                showMessage(client, "Video note sent (capture stopped: " + failure + ")");
            }
        } catch (Exception exception) {
            showMessage(client, "Video note failed: " + safeMessage(exception));
        } finally {
            closeRecorder();
        }
    }

    private void cancel() {
        recording = false;
        if (recorder != null) recorder.cancel();
        closeRecorder();
    }

    private void closeRecorder() {
        if (recorder != null) {
            recorder.close();
            recorder = null;
        } else if (camera != null) {
            camera.close();
        }
        camera = null;
    }

    private static void showMessage(Minecraft client, String message) {
        client.gui.setOverlayMessage(Component.literal(message), false);
    }

    private static String safeMessage(Exception exception) {
        String message = exception.getMessage();
        return message == null || message.isBlank() ? exception.getClass().getSimpleName() : message;
    }
}
