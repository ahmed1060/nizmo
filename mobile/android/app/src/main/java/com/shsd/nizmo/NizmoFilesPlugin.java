package com.shsd.nizmo;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;

/**
 * Files the web view can't show or download (lib/mobile/files.ts;
 * LATER_CHANGES_PLAN.md §7.77). The page fetches a file with the person's own
 * session and hands it over; this never asks the server for anything.
 *
 * - open: a PDF, in the phone's PDF app. That app may read this one file, and
 *   nothing else of ours;
 * - save: any file, where the person says in Android's own Save screen, so the
 *   app needs no storage permission.
 *
 * Until then a file is kept in the app's private cache, which no other app can
 * read, and is removed once saved, or an hour after it was opened, the next
 * time the app starts or is handed a file.
 *
 * Errors reject with a code: NO_VIEWER, FILE_UNAVAILABLE.
 */
@CapacitorPlugin(name = "NizmoFiles")
public class NizmoFilesPlugin extends Plugin {

    private static final String FOLDER = "handed-files";
    /** A PDF app may still be reading a file it was given, so it isn't removed at once. */
    private static final long KEPT_MS = 60 * 60 * 1000L;

    @Override
    public void load() {
        // Not all of them: Android may have closed the app behind its Save screen, whose answer is still to come.
        execute(this::removeOld);
    }

    @PluginMethod
    public void open(PluginCall call) {
        File file = keep(call);
        if (file == null) return;
        try {
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, "application/pdf");
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(view);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            remove(file);
            call.reject("No app on this phone opens PDFs.", "NO_VIEWER", e);
        } catch (Exception e) {
            remove(file);
            call.reject("The file couldn't be opened.", "FILE_UNAVAILABLE", e);
        }
    }

    @PluginMethod
    public void save(PluginCall call) {
        File file = keep(call);
        if (file == null) return;
        // Kept with the call, which Android may give back to a new run of the app (see load).
        call.getData().put("held", file.getParentFile().getName() + "/" + file.getName());
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        create.addCategory(Intent.CATEGORY_OPENABLE);
        create.setType(call.getString("type", "application/octet-stream"));
        create.putExtra(Intent.EXTRA_TITLE, file.getName());
        try {
            startActivityForResult(call, create, "savePlaceChosen");
        } catch (Exception e) {
            remove(file);
            call.reject("The file couldn't be saved.", "FILE_UNAVAILABLE", e);
        }
    }

    @ActivityCallback
    private void savePlaceChosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        File file = new File(folder(), call.getString("held", ""));
        Uri place = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        // Off the main thread: the place may be a drive on the internet.
        execute(() -> {
            try {
                if (place != null) copy(file, place);
                JSObject out = new JSObject();
                out.put("saved", place != null);
                call.resolve(out);
            } catch (Exception e) {
                // Android made the file, empty, when the place was chosen.
                try {
                    DocumentsContract.deleteDocument(getContext().getContentResolver(), place);
                } catch (Exception ignored) {
                    // Not every place lets it be removed.
                }
                call.reject("The file couldn't be saved.", "FILE_UNAVAILABLE", e);
            } finally {
                remove(file);
            }
        });
    }

    private File folder() {
        return new File(getContext().getCacheDir(), FOLDER);
    }

    /** The file handed over, in a folder of its own so its name stays as it is; null once the call is refused. */
    private File keep(PluginCall call) {
        removeOld();
        String data = call.getString("data");
        // Taken out of the call: Android keeps a call's options with the app's state while its Save screen is up,
        // and the app would be closed for a state as large as a file.
        call.getData().remove("data");
        if (data == null) {
            call.reject("No file was given.", "FILE_UNAVAILABLE");
            return null;
        }
        File own = new File(folder(), UUID.randomUUID().toString());
        File file = new File(own, safeName(call.getString("name", "")));
        try {
            if (!own.mkdirs()) throw new IOException("No folder for the file.");
            try (OutputStream out = new FileOutputStream(file)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
            }
            return file;
        } catch (IOException | IllegalArgumentException e) {
            remove(file);
            call.reject("The file couldn't be kept.", "FILE_UNAVAILABLE", e);
            return null;
        }
    }

    /** The page makes the name fit for a phone (phoneFileName); this only keeps it inside its folder. */
    private static String safeName(String name) {
        String safe = name.replaceAll("[/\\\\\\p{Cntrl}]", "-");
        return safe.isEmpty() || safe.startsWith(".") ? "Nizmo" + safe : safe;
    }

    private void copy(File file, Uri place) throws IOException {
        try (InputStream in = new FileInputStream(file); OutputStream out = getContext().getContentResolver().openOutputStream(place)) {
            if (out == null) throw new IOException("The place can't be written to.");
            byte[] part = new byte[64 * 1024];
            for (int n = in.read(part); n != -1; n = in.read(part)) out.write(part, 0, n);
        }
    }

    /** The file and the folder made for it. */
    private void remove(File file) {
        file.delete();
        File own = file.getParentFile();
        if (own != null && folder().equals(own.getParentFile())) own.delete();
    }

    private void removeOld() {
        File[] all = folder().listFiles();
        if (all == null) return;
        long before = System.currentTimeMillis() - KEPT_MS;
        for (File own : all) {
            if (own.lastModified() > before) continue;
            File[] files = own.listFiles();
            if (files != null) for (File file : files) file.delete();
            own.delete();
        }
    }
}
