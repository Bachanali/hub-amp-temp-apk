package com.hubamptemp.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Encrypted storage backed by the Android Keystore (AES/GCM, 256-bit).
 * The key never leaves secure hardware; only ciphertext is written to prefs.
 */
public final class SecureStore {

    private static final String ALIAS = "hubamptemp_secure_v1";
    private static final String PREFS = "hubamptemp_secure_prefs";
    private static final int IV_LENGTH = 12;
    private static final int TAG_LENGTH = 128;

    private final SharedPreferences prefs;

    public SecureStore(Context context) {
        prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        ensureKey();
    }

    private void ensureKey() {
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            if (ks.containsAlias(ALIAS)) return;
            KeyGenerator kg = KeyGenerator.getInstance(
                    KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            kg.init(new KeyGenParameterSpec.Builder(ALIAS,
                            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build());
            kg.generateKey();
        } catch (Exception ignored) {
            // Keystore unavailable on this device: values fall back to empty reads.
        }
    }

    private Cipher cipher(int mode, byte[] iv) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        SecretKey key = (SecretKey) ks.getKey(ALIAS, null);
        Cipher c = Cipher.getInstance(
                KeyProperties.KEY_ALGORITHM_AES + "/"
                        + KeyProperties.BLOCK_MODE_GCM + "/"
                        + KeyProperties.ENCRYPTION_PADDING_NONE);
        if (mode == Cipher.ENCRYPT_MODE) {
            c.init(Cipher.ENCRYPT_MODE, key);
        } else {
            c.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_LENGTH, iv));
        }
        return c;
    }

    public void put(String key, String value) {
        if (value == null) return;
        try {
            Cipher c = cipher(Cipher.ENCRYPT_MODE, null);
            byte[] iv = c.getIV();
            byte[] encrypted = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
            byte[] combined = new byte[iv.length + encrypted.length];
            System.arraycopy(iv, 0, combined, 0, iv.length);
            System.arraycopy(encrypted, 0, combined, iv.length, encrypted.length);
            prefs.edit().putString(key,
                    Base64.encodeToString(combined, Base64.NO_WRAP)).apply();
        } catch (Exception ignored) {
            // Never persist plaintext.
        }
    }

    public String get(String key) {
        String stored = prefs.getString(key, "");
        if (stored == null || stored.isEmpty()) return "";
        try {
            byte[] combined = Base64.decode(stored, Base64.NO_WRAP);
            if (combined.length <= IV_LENGTH) return "";
            byte[] iv = new byte[IV_LENGTH];
            byte[] encrypted = new byte[combined.length - IV_LENGTH];
            System.arraycopy(combined, 0, iv, 0, IV_LENGTH);
            System.arraycopy(combined, IV_LENGTH, encrypted, 0, encrypted.length);
            Cipher c = cipher(Cipher.DECRYPT_MODE, iv);
            return new String(c.doFinal(encrypted), StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            return "";
        }
    }

    public void remove(String... keys) {
        SharedPreferences.Editor editor = prefs.edit();
        for (String key : keys) editor.remove(key);
        editor.apply();
    }
}
