package app.warnox.archive;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.WindowManager;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.common.moduleinstall.ModuleInstall;
import com.google.mlkit.vision.documentscanner.GmsDocumentScanner;
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions;
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning;
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Coffre matériel, empreinte, blocage des captures d'écran et scanner de documents. */
@CapacitorPlugin(name = "Warnox")
public class WarnoxPlugin extends Plugin {

    private static final String DATA_KEY = "warnox_data";
    private static final String BIO_KEY = "warnox_bio";
    private static final String BIO_PREF = "bio";
    private static final int STRONG = BiometricManager.Authenticators.BIOMETRIC_STRONG;

    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean secureWanted = false;
    private ActivityResultLauncher<IntentSenderRequest> scanner;
    private PluginCall scanCall;
    private final List<File> scanned = new ArrayList<>();

    @Override
    public void load() {
        scanner = bridge.registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), (result) -> {
            PluginCall call = scanCall;
            scanCall = null;
            if (call == null) return;
            JSArray pages = new JSArray();
            if (result.getResultCode() == Activity.RESULT_OK) {
                GmsDocumentScanningResult r = GmsDocumentScanningResult.fromActivityResultIntent(result.getData());
                if (r != null && r.getPages() != null) {
                    for (GmsDocumentScanningResult.Page p : r.getPages()) {
                        Uri uri = p.getImageUri();
                        pages.put(uri.toString());
                        if ("file".equals(uri.getScheme()) && uri.getPath() != null) scanned.add(new File(uri.getPath()));
                    }
                }
            }
            call.resolve(new JSObject().put("pages", pages));
        });
        fetchScanner();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("warnox_secure", Context.MODE_PRIVATE);
    }

    // ── Coffre ──────────────────────────────────────────────────────────────

    private static KeyStore store() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        return ks;
    }

    private static SecretKey key(String alias, boolean biometric, boolean create) throws Exception {
        SecretKey existing = (SecretKey) store().getKey(alias, null);
        if (existing != null || !create) return existing;
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256);
        if (biometric) {
            b.setUserAuthenticationRequired(true).setInvalidatedByBiometricEnrollment(true);
            if (Build.VERSION.SDK_INT >= 30) b.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        }
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(b.build());
        return g.generateKey();
    }

    private static Cipher cipher(int mode, SecretKey key, byte[] iv) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        if (iv == null) c.init(mode, key);
        else c.init(mode, key, new GCMParameterSpec(128, iv));
        return c;
    }

    private static String pack(Cipher c, String value) throws Exception {
        byte[] ct = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + "." + Base64.encodeToString(ct, Base64.NO_WRAP);
    }

    @PluginMethod
    public void secureSet(PluginCall call) {
        try {
            String box = pack(cipher(Cipher.ENCRYPT_MODE, key(DATA_KEY, false, true), null), call.getString("value", ""));
            if (!prefs().edit().putString("v:" + call.getString("key"), box).commit()) throw new Exception("disque");
            call.resolve();
        } catch (Exception e) {
            call.reject("Le coffre du téléphone est indisponible.", "KEYSTORE", e);
        }
    }

    @PluginMethod
    public void secureGet(PluginCall call) {
        try {
            String box = prefs().getString("v:" + call.getString("key"), null);
            SecretKey k = key(DATA_KEY, false, false);
            JSObject out = new JSObject();
            if (box == null || k == null) {
                out.put("value", JSObject.NULL);
            } else {
                String[] p = box.split("\\.");
                byte[] clear = cipher(Cipher.DECRYPT_MODE, k, Base64.decode(p[0], Base64.NO_WRAP)).doFinal(Base64.decode(p[1], Base64.NO_WRAP));
                out.put("value", new String(clear, StandardCharsets.UTF_8));
            }
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Le coffre du téléphone est indisponible.", "KEYSTORE", e);
        }
    }

    @PluginMethod
    public void secureRemove(PluginCall call) {
        prefs().edit().remove("v:" + call.getString("key")).commit();
        call.resolve();
    }

    // ── Empreinte : la clé ne s'ouvre qu'avec une empreinte reconnue par le matériel ──

    @PluginMethod
    public void bioStatus(PluginCall call) {
        boolean ok = BiometricManager.from(getContext()).canAuthenticate(STRONG) == BiometricManager.BIOMETRIC_SUCCESS;
        call.resolve(new JSObject().put("available", ok).put("enrolled", prefs().contains(BIO_PREF)));
    }

    private void dropBio() {
        prefs().edit().remove(BIO_PREF).commit();
        try {
            store().deleteEntry(BIO_KEY);
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void bioClear(PluginCall call) {
        dropBio();
        call.resolve();
    }

    private interface Use {
        void with(Cipher c) throws Exception;
    }

    private void prompt(PluginCall call, String title, Cipher c, Use use) {
        getActivity().runOnUiThread(() -> {
            BiometricPrompt p = new BiometricPrompt(getActivity(), ContextCompat.getMainExecutor(getContext()), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult r) {
                    try {
                        use.with(r.getCryptoObject().getCipher());
                    } catch (Exception e) {
                        call.reject("Empreinte indisponible. Utilisez votre code.", "BIO", e);
                    }
                }

                @Override
                public void onAuthenticationError(int code, @NonNull CharSequence msg) {
                    call.reject(msg.toString(), "CANCELED");
                }
            });
            p.authenticate(
                new BiometricPrompt.PromptInfo.Builder().setTitle(title).setNegativeButtonText("Annuler").setAllowedAuthenticators(STRONG).build(),
                new BiometricPrompt.CryptoObject(c)
            );
        });
    }

    @PluginMethod
    public void bioEnroll(PluginCall call) {
        String secret = call.getString("secret");
        try {
            dropBio();
            Cipher c = cipher(Cipher.ENCRYPT_MODE, key(BIO_KEY, true, true), null);
            prompt(call, "Activer l’empreinte", c, (ok) -> {
                prefs().edit().putString(BIO_PREF, pack(ok, secret)).commit();
                call.resolve();
            });
        } catch (Exception e) {
            call.reject("L’empreinte n’a pas pu être activée.", "BIO", e);
        }
    }

    @PluginMethod
    public void bioUnlock(PluginCall call) {
        try {
            String box = prefs().getString(BIO_PREF, null);
            SecretKey k = key(BIO_KEY, true, false);
            if (box == null || k == null) {
                call.reject("Empreinte non activée.", "BIO");
                return;
            }
            String[] p = box.split("\\.");
            Cipher c = cipher(Cipher.DECRYPT_MODE, k, Base64.decode(p[0], Base64.NO_WRAP));
            prompt(call, "Dossiers privés", c, (ok) ->
                call.resolve(new JSObject().put("secret", new String(ok.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8)))
            );
        } catch (KeyPermanentlyInvalidatedException e) {
            dropBio();
            call.reject("Les empreintes du téléphone ont changé.", "INVALIDATED");
        } catch (Exception e) {
            call.reject("Empreinte indisponible. Utilisez votre code.", "BIO", e);
        }
    }

    // ── Captures d'écran ────────────────────────────────────────────────────

    @PluginMethod
    public void setSecureScreen(PluginCall call) {
        secureWanted = call.getBoolean("on", false);
        if (secureWanted) main.post(() -> getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE));
        else releaseLater();
        call.resolve();
    }

    /** Levé avec retard et seulement au premier plan : l'aperçu des applications récentes ne montre jamais un dossier privé. */
    private void releaseLater() {
        main.postDelayed(() -> {
            if (!secureWanted && bridge.getApp().isActive()) getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }, 700);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (!secureWanted) releaseLater();
    }

    // ── Scanner ─────────────────────────────────────────────────────────────

    private static GmsDocumentScanner scannerClient() {
        return GmsDocumentScanning.getClient(
            new GmsDocumentScannerOptions.Builder()
                .setGalleryImportAllowed(false)
                .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
                .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
                .build()
        );
    }

    /** Fait télécharger le scanner par Google Play en arrière-plan, pour qu'il soit prêt même hors ligne. */
    private void fetchScanner() {
        try {
            ModuleInstall.getClient(getContext()).deferredInstall(scannerClient());
        } catch (RuntimeException ignored) {} // téléphone sans services Google : l'appareil photo prend le relais
    }

    @PluginMethod
    public void scan(PluginCall call) {
        try {
            GmsDocumentScanner client = scannerClient();
            ModuleInstall.getClient(getContext())
                .areModulesAvailable(client)
                .addOnFailureListener((e) -> call.reject("Scanner indisponible.", "UNAVAILABLE", e))
                .addOnSuccessListener((r) -> {
                    if (!r.areModulesAvailable()) {
                        fetchScanner();
                        call.reject("Scanner pas encore téléchargé.", "UNAVAILABLE");
                        return;
                    }
                    client
                        .getStartScanIntent(getActivity())
                        .addOnFailureListener((e) -> call.reject("Scanner indisponible.", "UNAVAILABLE", e))
                        .addOnSuccessListener((sender) -> {
                            scanCall = call;
                            scanner.launch(new IntentSenderRequest.Builder(sender).build());
                        });
                });
        } catch (RuntimeException e) {
            call.reject("Scanner indisponible.", "UNAVAILABLE", e);
        }
    }

    @PluginMethod
    public void clearScan(PluginCall call) {
        for (File f : scanned) f.delete();
        scanned.clear();
        call.resolve();
    }
}
