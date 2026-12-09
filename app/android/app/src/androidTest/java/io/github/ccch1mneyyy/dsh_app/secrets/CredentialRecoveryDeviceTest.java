package io.github.ccch1mneyyy.dsh_app.secrets;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.test.AndroidTestCase;

import com.it_nomads.fluttersecurestorage.FlutterSecureStoragePlugin;

import java.security.KeyStore;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

import io.flutter.embedding.engine.FlutterEngine;
import io.flutter.plugin.common.MethodCall;
import io.flutter.plugin.common.MethodChannel;

/** Destructive only inside a disposable DSH_SIDE_BUILD=1 test installation. */
@SuppressWarnings("deprecation")
public class CredentialRecoveryDeviceTest extends AndroidTestCase {
    private static final String DATA = "FlutterSecureStorage";
    private static final String KEYS = "FlutterSecureKeyStorage";
    private static final String PREFIX = "VGhpcyBpcyB0aGUgcHJlZml4IGZvciBhIHNlY3VyZSBzdG9yYWdlCg_";
    private static final String WRAPPED = "AESVGhpcyBpcyB0aGUga2V5IGZvciBhIHNlY3VyZSBzdG9yYWdlIEFFUyBLZXkK";
    private final Handler main = new Handler(Looper.getMainLooper());
    private FlutterEngine engine;
    private CredentialRecoveryPlugin storage;

    @Override
    protected void setUp() throws Exception {
        super.setUp();
        assertEquals("Refusing to clear a non-test installation",
                "io.github.ccch1mneyyy.dsh_app.test", getContext().getPackageName());
        onMain(() -> {
            engine = new FlutterEngine(getContext());
            engine.getPlugins().remove(FlutterSecureStoragePlugin.class);
            storage = new CredentialRecoveryPlugin();
            engine.getPlugins().add(storage);
            return null;
        });
        // No Dart entrypoint is executed; all stored values in this test are synthetic.
        success(call("recover", Collections.singletonMap("confirmed", true)));
        assertTrue(prefs("FlutterSharedPreferences").edit().putString("s02_host_configuration", "kept").commit());
        success(call("write", args("saved", "synthetic credential")));
    }

    @Override
    protected void tearDown() throws Exception {
        try {
            if (engine != null) {
                try {
                    success(call("recover", Collections.singletonMap("confirmed", true)));
                } finally {
                    onMain(() -> { engine.destroy(); return null; });
                    prefs("FlutterSharedPreferences").edit().remove("s02_host_configuration").commit();
                }
            }
        } finally {
            super.tearDown();
        }
    }

    public void testCorruptEntryRequiresConfirmationAndAllowsFreshWrites() throws Exception {
        assertTrue(prefs(DATA).edit().putString(PREFIX + "saved", "invalid * base64").commit());
        Reply unreadable = call("readAll", args(null, null));
        assertEquals("Exception encountered", unreadable.code);
        assertTrue(String.valueOf(unreadable.details).contains("bad base-64"));
        assertEquals("invalid * base64", prefs(DATA).getString(PREFIX + "saved", null));
        assertEquals("bad_args", call("recover", Collections.singletonMap("confirmed", false)).code);
        assertEquals("invalid * base64", prefs(DATA).getString(PREFIX + "saved", null));
        assertRecoveryAndFreshWrite();
    }

    public void testBrokenWrappedKeyRecoversWithoutInitializingTheOldCipher() throws Exception {
        Map<String, ?> before = prefs(DATA).getAll();
        assertTrue(prefs(KEYS).edit().putString(WRAPPED, "eA==").commit());
        onMain(() -> {
            engine.getPlugins().remove(CredentialRecoveryPlugin.class);
            storage = new CredentialRecoveryPlugin();
            engine.getPlugins().add(storage);
            return null;
        });
        Reply unreadable = call("readAll", args(null, null));
        assertEquals("Exception encountered", unreadable.code);
        assertEquals(before, prefs(DATA).getAll());
        assertEquals("eA==", prefs(KEYS).getString(WRAPPED, null));
        assertEquals("bad_args", call("recover", Collections.singletonMap("confirmed", false)).code);
        assertEquals("eA==", prefs(KEYS).getString(WRAPPED, null));
        System.out.println("S02 wrapped-key failure: " + unreadable.message);
        assertRecoveryAndFreshWrite();
    }

    private void assertRecoveryAndFreshWrite() throws Exception {
        success(call("recover", Collections.singletonMap("confirmed", true)));
        for (String name : new String[] {DATA, KEYS,
                "FlutterSecureStorageConfiguration:" + DATA, "FlutterSecureStorageConfiguration"}) {
            assertTrue(name, prefs(name).getAll().isEmpty());
        }
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        assertFalse(keys.containsAlias(getContext().getPackageName() + ".FlutterSecureStoragePluginKeyOAEP"));
        assertFalse(keys.containsAlias(getContext().getPackageName() + ".FlutterSecureStoragePluginKey"));
        assertEquals("kept", prefs("FlutterSharedPreferences").getString("s02_host_configuration", null));
        Reply empty = call("readAll", args(null, null));
        success(empty);
        assertTrue(((Map<?, ?>) empty.value).isEmpty());
        success(call("write", args("fresh", "new synthetic credential")));
        Reply fresh = call("read", args("fresh", null));
        success(fresh);
        assertEquals("new synthetic credential", fresh.value);
    }

    private SharedPreferences prefs(String name) {
        return getContext().getSharedPreferences(name, Context.MODE_PRIVATE);
    }

    private Map<String, Object> args(String key, String value) {
        Map<String, Object> args = new HashMap<>();
        args.put("options", Collections.singletonMap("resetOnError", "false"));
        if (key != null) args.put("key", key);
        if (value != null) args.put("value", value);
        return args;
    }

    private Reply call(String method, Map<String, ?> args) throws Exception {
        Reply reply = new Reply();
        onMain(() -> { storage.onMethodCall(new MethodCall(method, args), reply); return null; });
        assertTrue("Storage call did not finish: " + method, reply.done.await(20, TimeUnit.SECONDS));
        return reply;
    }

    private <T> T onMain(Callable<T> operation) throws Exception {
        FutureTask<T> task = new FutureTask<>(operation);
        assertTrue(main.post(task));
        return task.get(20, TimeUnit.SECONDS);
    }

    private void success(Reply reply) {
        assertNull(reply.message, reply.code);
    }

    private static final class Reply implements MethodChannel.Result {
        final CountDownLatch done = new CountDownLatch(1);
        String code;
        String message;
        Object details;
        Object value;

        @Override public void success(Object value) { this.value = value; done.countDown(); }
        @Override public void error(String code, String message, Object details) {
            this.code = code; this.message = message; this.details = details; done.countDown();
        }
        @Override public void notImplemented() { code = "notImplemented"; done.countDown(); }
    }
}
