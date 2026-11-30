// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package com.alexicourieux.farmregister.app;

import android.os.Build;
import android.os.CancellationSignal;
import androidx.core.content.ContextCompat;
import androidx.credentials.CreateCredentialResponse;
import androidx.credentials.CreatePublicKeyCredentialRequest;
import androidx.credentials.CreatePublicKeyCredentialResponse;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.GetPublicKeyCredentialOption;
import androidx.credentials.PublicKeyCredential;
import androidx.credentials.exceptions.CreateCredentialCancellationException;
import androidx.credentials.exceptions.CreateCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Passkeys in the Android app (ADR 0015), through Credential Manager. The app's page is
 * https://localhost, so WebAuthn in the WebView can't reach a server's passkeys; Credential
 * Manager can, for a server whose /.well-known/assetlinks.json names this app and its signing key.
 * It takes and gives the WebAuthn JSON forms the server speaks. Nothing is logged: the JSON holds
 * the person's email (the passkey's user name).
 */
@CapacitorPlugin(name = "Passkeys")
public class PasskeysPlugin extends Plugin {
    /** Same rule as SecureTokens (ADR 0014): on the legacy bridge any frame could call plugins. */
    private boolean refused(PluginCall call) {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && !getBridge().getConfig().isUsingLegacyBridge()) return false;
        call.reject("Passkeys are not available here", "NotSupportedError");
        return true;
    }

    /** Credential Manager keeps passkeys from Android 9 (API 28) on. */
    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P);
        call.resolve(result);
    }

    /** Makes a passkey: { requestJson } (PublicKeyCredentialCreationOptionsJSON) → { responseJson }. */
    @PluginMethod
    public void create(PluginCall call) {
        if (refused(call)) return;
        String json = call.getString("requestJson");
        if (json == null) {
            call.reject("requestJson is required", "TypeError");
            return;
        }
        CredentialManager manager = CredentialManager.create(getContext());
        manager.createCredentialAsync(
            getActivity(),
            new CreatePublicKeyCredentialRequest(json),
            new CancellationSignal(),
            ContextCompat.getMainExecutor(getContext()),
            new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                @Override
                public void onResult(CreateCredentialResponse response) {
                    if (!(response instanceof CreatePublicKeyCredentialResponse)) {
                        call.reject("Not a passkey", "UnknownError");
                        return;
                    }
                    JSObject result = new JSObject();
                    result.put("responseJson", ((CreatePublicKeyCredentialResponse) response).getRegistrationResponseJson());
                    call.resolve(result);
                }

                @Override
                public void onError(CreateCredentialException e) {
                    if (e instanceof CreateCredentialCancellationException) call.reject("Cancelled", "NotAllowedError");
                    else call.reject(errorMessage(e.getType()), domName(e.getType()));
                }
            }
        );
    }

    /** Uses a passkey: { requestJson } (PublicKeyCredentialRequestOptionsJSON) → { responseJson }. */
    @PluginMethod
    public void get(PluginCall call) {
        if (refused(call)) return;
        String json = call.getString("requestJson");
        if (json == null) {
            call.reject("requestJson is required", "TypeError");
            return;
        }
        GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(new GetPublicKeyCredentialOption(json)).build();
        CredentialManager manager = CredentialManager.create(getContext());
        manager.getCredentialAsync(
            getActivity(),
            request,
            new CancellationSignal(),
            ContextCompat.getMainExecutor(getContext()),
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(GetCredentialResponse response) {
                    Credential credential = response.getCredential();
                    if (!(credential instanceof PublicKeyCredential)) {
                        call.reject("Not a passkey", "UnknownError");
                        return;
                    }
                    JSObject result = new JSObject();
                    result.put("responseJson", ((PublicKeyCredential) credential).getAuthenticationResponseJson());
                    call.resolve(result);
                }

                @Override
                public void onError(GetCredentialException e) {
                    // No passkey for this server on the phone, or the person closed the sheet: the
                    // same to the page as in a browser, which then offers the emailed code.
                    if (e instanceof GetCredentialCancellationException || e instanceof NoCredentialException) call.reject("Cancelled", "NotAllowedError");
                    else call.reject(errorMessage(e.getType()), domName(e.getType()));
                }
            }
        );
    }

    /**
     * The WebAuthn DOMException name of a Credential Manager error type, so the page handles both
     * alike (e.g. "...TYPE_INVALID_STATE_ERROR": this phone already has a passkey for the account).
     */
    static String domName(String type) {
        if (type == null) return "UnknownError";
        if (type.contains("INVALID_STATE_ERROR")) return "InvalidStateError";
        if (type.contains("NOT_ALLOWED_ERROR")) return "NotAllowedError";
        if (type.contains("NOT_SUPPORTED_ERROR") || type.contains("PROVIDER_CONFIGURATION")) return "NotSupportedError";
        if (type.contains("SECURITY_ERROR")) return "SecurityError";
        if (type.contains("ABORT_ERROR") || type.contains("INTERRUPTED")) return "AbortError";
        return "UnknownError";
    }

    /** The error's type only: its message can name the account. */
    private static String errorMessage(String type) {
        return type == null ? "Passkey failed" : type.substring(type.lastIndexOf('.') + 1);
    }
}
