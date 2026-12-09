package io.github.ccch1mneyyy.dsh_app.secrets;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import com.it_nomads.fluttersecurestorage.FlutterSecureStoragePlugin;

import java.io.IOException;
import java.security.KeyStore;
import java.util.ArrayDeque;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import io.flutter.embedding.engine.plugins.FlutterPlugin;
import io.flutter.plugin.common.MethodCall;
import io.flutter.plugin.common.MethodChannel;

/** Serializes explicit recovery with the locked secure-storage plugin's calls. */
public final class CredentialRecoveryPlugin implements FlutterPlugin, MethodChannel.MethodCallHandler {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ArrayDeque<Pending> pending = new ArrayDeque<>();
    private FlutterPluginBinding binding;
    private MethodChannel channel;
    private FlutterSecureStoragePlugin delegate;
    private ExecutorService recoveryWorker;
    private Pending active;

    @Override
    public void onAttachedToEngine(FlutterPluginBinding binding) {
        this.binding = binding;
        channel = new MethodChannel(binding.getBinaryMessenger(), "plugins.it_nomads.com/flutter_secure_storage");
        recoveryWorker = Executors.newSingleThreadExecutor();
        attachDelegate(binding);
    }

    private void attachDelegate(FlutterPluginBinding binding) {
        delegate = new FlutterSecureStoragePlugin();
        delegate.onAttachedToEngine(binding);
        // The delegate installs its own handler during attach.
        channel.setMethodCallHandler(this);
    }

    @Override
    public void onDetachedFromEngine(FlutterPluginBinding binding) {
        this.binding = null;
        if (delegate != null) delegate.onDetachedFromEngine(binding);
        delegate = null;
        channel.setMethodCallHandler(null);
        recoveryWorker.shutdown();
        Pending detached = active;
        if (detached != null) finish(detached, () -> detached.result.error("secrets_unavailable", "Engine detached", null));
        while (!pending.isEmpty()) {
            pending.removeFirst().result.error("secrets_unavailable", "Engine detached", null);
        }
    }

    @Override
    public void onMethodCall(MethodCall call, MethodChannel.Result result) {
        if (binding == null) {
            result.error("secrets_unavailable", "Engine detached", null);
            return;
        }
        pending.addLast(new Pending(call, result));
        drain();
    }

    private void drain() {
        if (active != null || binding == null || pending.isEmpty()) return;
        Pending request = pending.removeFirst();
        active = request;
        if ("recover".equals(request.call.method)) {
            if (!(request.call.arguments instanceof Map) ||
                !Boolean.TRUE.equals(((Map<?, ?>) request.call.arguments).get("confirmed"))) {
                finish(request, () -> request.result.error("bad_args", "Explicit confirmation required", null));
            } else {
                recover(request);
            }
            return;
        }
        try {
            delegate.onMethodCall(request.call, new MethodChannel.Result() {
                @Override
                public void success(Object value) {
                    finish(request, () -> request.result.success(value));
                }

                @Override
                public void error(String code, String message, Object details) {
                    finish(request, () -> request.result.error(code, message, details));
                }

                @Override
                public void notImplemented() {
                    finish(request, request.result::notImplemented);
                }
            });
        } catch (RuntimeException error) {
            finish(request, () -> request.result.error("secrets_unavailable", error.getMessage(), null));
        }
    }

    private void recover(Pending request) {
        FlutterPluginBinding recoveringBinding = binding;
        // deleteAll also initializes the cipher, so it cannot recover a broken
        // initialization key. Retire cached configuration/ciphers before clearing.
        try {
            FlutterSecureStoragePlugin old = delegate;
            delegate = null;
            if (old != null) old.onDetachedFromEngine(recoveringBinding);
            channel.setMethodCallHandler(this);
            recoveryWorker.execute(() -> {
                Exception failure = null;
                try {
                    clearDefaultStore(recoveringBinding.getApplicationContext());
                } catch (Exception error) {
                    failure = error;
                }
                Exception clearFailure = failure;
                main.post(() -> completeRecovery(request, recoveringBinding, clearFailure));
            });
        } catch (RuntimeException error) {
            completeRecovery(request, recoveringBinding, error);
        }
    }

    private void completeRecovery(Pending request, FlutterPluginBinding recoveringBinding, Exception failure) {
        // A detached engine must not acquire a new plugin or handler.
        if (binding != recoveringBinding) return;
        try {
            attachDelegate(recoveringBinding);
        } catch (RuntimeException error) {
            delegate = null;
            channel.setMethodCallHandler(this);
            if (failure == null) failure = error;
        }
        Exception reportedFailure = failure;
        finish(request, () -> {
            if (reportedFailure == null) request.result.success(null);
            else request.result.error("secrets_io", reportedFailure.getMessage(), null);
        });
    }

    private static void clearDefaultStore(Context context) throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        // flutter_secure_storage 11.2.0: default data, wrapped keys, namespaced
        // algorithm/migration config and its legacy fallback. No host settings,
        // custom storageNamespace preferences, or unrelated aliases are cleared.
        for (String name : new String[] {
            "FlutterSecureStorage", "FlutterSecureKeyStorage",
            "FlutterSecureStorageConfiguration:FlutterSecureStorage", "FlutterSecureStorageConfiguration"
        }) {
            if (!context.getSharedPreferences(name, Context.MODE_PRIVATE).edit().clear().commit()) {
                throw new IOException("Could not clear credential storage: " + name);
            }
        }
        keys.deleteEntry(context.getPackageName() + ".FlutterSecureStoragePluginKeyOAEP");
        keys.deleteEntry(context.getPackageName() + ".FlutterSecureStoragePluginKey");
    }

    private void finish(Pending request, Runnable reply) {
        if (request.finished) return;
        request.finished = true;
        try {
            reply.run();
        } finally {
            if (active == request) active = null;
            main.post(this::drain);
        }
    }

    private static final class Pending {
        final MethodCall call;
        final MethodChannel.Result result;
        boolean finished;

        Pending(MethodCall call, MethodChannel.Result result) {
            this.call = call;
            this.result = result;
        }
    }
}
