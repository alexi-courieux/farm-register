// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package com.alexicourieux.farmregister.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.HashMap;
import java.util.Map;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The account tokens of this device (ADR 0014), encrypted with an AES-GCM key that lives in the
 * Android Keystore and never leaves it. Only the ciphertext is in the app's private preferences
 * (the app has no Android backup: allowBackup="false"), so a copy of the app's files is useless
 * without the key. Values are never logged.
 */
final class SecureTokens {
    private static final String TAG = "FarmSecureTokens";
    private static final String KEY_ALIAS = "farm-register-tokens";
    private static final String PREFS = "secure_tokens";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;

    private SecureTokens() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static synchronized SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        KeyStore.Entry entry = store.getEntry(KEY_ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(
            new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }

    static synchronized void put(Context context, String name, String value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        // The entry's name is authenticated with it: a value can't be moved to another name.
        cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        byte[] sealed = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        byte[] out = ByteBuffer.allocate(iv.length + sealed.length).put(iv).put(sealed).array();
        if (!prefs(context).edit().putString(name, Base64.encodeToString(out, Base64.NO_WRAP)).commit()) {
            throw new IllegalStateException("not saved");
        }
    }

    static synchronized void remove(Context context, String name) {
        if (!prefs(context).edit().remove(name).commit()) throw new IllegalStateException("not removed");
    }

    /**
     * Every value. A value whose key is gone for good (the Keystore was reset, the app's data
     * restored onto another phone) is dropped: its person signs in again. Throws when the Keystore
     * can't be used right now, so the caller keeps its accounts and tries again later instead of
     * taking a passing failure for a lost key.
     */
    static synchronized Map<String, String> all(Context context) throws Exception {
        Map<String, String> out = new HashMap<>();
        SharedPreferences prefs = prefs(context);
        Map<String, ?> entries = prefs.getAll();
        if (entries.isEmpty()) return out;
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias(KEY_ALIAS)) {
            Log.w(TAG, "key gone: " + entries.size() + " entries dropped");
            prefs.edit().clear().commit();
            return out;
        }
        SecretKey key = key();
        for (Map.Entry<String, ?> e : entries.entrySet()) {
            if (!(e.getValue() instanceof String)) continue;
            byte[] raw = Base64.decode((String) e.getValue(), Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            try {
                cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, raw, 0, IV_BYTES));
                cipher.updateAAD(e.getKey().getBytes(StandardCharsets.UTF_8));
                out.put(e.getKey(), new String(cipher.doFinal(raw, IV_BYTES, raw.length - IV_BYTES), StandardCharsets.UTF_8));
            } catch (KeyPermanentlyInvalidatedException | AEADBadTagException lost) {
                Log.w(TAG, "an entry can no longer be read: dropped");
                prefs.edit().remove(e.getKey()).commit();
            }
        }
        return out;
    }
}
