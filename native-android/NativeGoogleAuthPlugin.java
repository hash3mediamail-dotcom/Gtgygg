package com.hash3media.app;

import android.app.Activity;
import android.os.CancellationSignal;

import androidx.annotation.NonNull;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException;

import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "NativeGoogleAuth")
public class NativeGoogleAuthPlugin extends Plugin {
    private final Executor executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void signIn(PluginCall call) {
        String serverClientId = call.getString("serverClientId");
        if (serverClientId == null || serverClientId.trim().isEmpty()) {
            call.reject("Missing Google Web Client ID.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Android activity is not ready.");
            return;
        }

        CredentialManager credentialManager = CredentialManager.create(activity);
        GetSignInWithGoogleOption signInOption =
                new GetSignInWithGoogleOption.Builder(serverClientId.trim()).build();

        GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(signInOption)
                .build();

        requestCredential(activity, credentialManager, request, serverClientId.trim(), true, call);
    }

    private void requestCredential(
            Activity activity,
            CredentialManager credentialManager,
            GetCredentialRequest request,
            String serverClientId,
            boolean allowFallback,
            PluginCall call
    ) {
        CancellationSignal cancellationSignal = new CancellationSignal();
        credentialManager.getCredentialAsync(
                activity,
                request,
                cancellationSignal,
                executor,
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(@NonNull GetCredentialResponse response) {
                        Credential credential = response.getCredential();
                        if (credential instanceof CustomCredential) {
                            CustomCredential custom = (CustomCredential) credential;
                            String credType = custom.getType();
                            if (GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credType)
                                    || GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_SIWG_CREDENTIAL.equals(credType)) {
                                try {
                                    GoogleIdTokenCredential googleCred =
                                            GoogleIdTokenCredential.createFrom(custom.getData());
                                    JSObject result = new JSObject();
                                    result.put("idToken", googleCred.getIdToken());
                                    result.put("email", googleCred.getId());
                                    if (googleCred.getDisplayName() != null) {
                                        result.put("displayName", googleCred.getDisplayName());
                                    }
                                    if (googleCred.getProfilePictureUri() != null) {
                                        result.put("photoUrl", googleCred.getProfilePictureUri().toString());
                                    }
                                    call.resolve(result);
                                    return;
                                } catch (GoogleIdTokenParsingException e) {
                                    call.reject("Failed to read Google account credential: " + e.getMessage());
                                    return;
                                }
                            }
                        }
                        call.reject("Unsupported Google credential returned by Android.");
                    }

                    @Override
                    public void onError(@NonNull GetCredentialException e) {
                        if (e instanceof GetCredentialCancellationException) {
                            call.reject("popup-closed-by-user");
                            return;
                        }
                        if (allowFallback && e instanceof NoCredentialException) {
                            GetGoogleIdOption fallbackOption = new GetGoogleIdOption.Builder()
                                    .setFilterByAuthorizedAccounts(false)
                                    .setAutoSelectEnabled(false)
                                    .setServerClientId(serverClientId)
                                    .build();
                            GetCredentialRequest fallbackRequest = new GetCredentialRequest.Builder()
                                    .addCredentialOption(fallbackOption)
                                    .build();
                            requestCredential(
                                    activity,
                                    credentialManager,
                                    fallbackRequest,
                                    serverClientId,
                                    false,
                                    call
                            );
                            return;
                        }
                        String detail = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                        call.reject(e.getClass().getSimpleName() + ": " + detail);
                    }
                }
        );
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        CredentialManager credentialManager = CredentialManager.create(activity);
        credentialManager.clearCredentialStateAsync(
                new ClearCredentialStateRequest(),
                new CancellationSignal(),
                executor,
                new CredentialManagerCallback<Void, ClearCredentialException>() {
                    @Override
                    public void onResult(Void unused) {
                        call.resolve();
                    }

                    @Override
                    public void onError(@NonNull ClearCredentialException e) {
                        call.resolve();
                    }
                }
        );
    }
}
