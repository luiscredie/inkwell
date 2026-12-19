import UIKit
import Capacitor
import AuthenticationServices

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = MainViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

// The app's bridge, plus the plugins that live in the app itself (not in node_modules).
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(InkwellPasskeyPlugin())
    }
}

// Passkeys for inkwell.com.br made by iOS itself. The pages run from the app's own copy of the site, not from
// inkwell.com.br, so the WebView's WebAuthn cannot use the site's passkeys. With Associated Domains
// (webcredentials:inkwell.com.br, App.entitlements) and site/.well-known/apple-app-site-association, iOS lets the app
// make and use them; Supabase sees origin https://inkwell.com.br, the same passkey as on the site.
// JS (src/site/cloud.js): Capacitor.registerPlugin("InkwellPasskey").create({ options }) / .get({ options }), with the
// WebAuthn JSON options Supabase sends; it resolves with the credential JSON (base64url) Supabase verifies.
@objc(InkwellPasskeyPlugin)
public class InkwellPasskeyPlugin: CAPPlugin, CAPBridgedPlugin, ASAuthorizationControllerDelegate,
    ASAuthorizationControllerPresentationContextProviding {
    public let identifier = "InkwellPasskeyPlugin"
    public let jsName = "InkwellPasskey"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "create", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise)
    ]
    private static let defaultRP = "inkwell.com.br"
    private var pending: CAPPluginCall?
    private var controller: ASAuthorizationController?

    @objc func create(_ call: CAPPluginCall) {
        guard let o = call.getObject("options") else { call.reject("no options", "invalid_argument"); return }
        // Supabase may wrap the WebAuthn options in "publicKey"
        let opts = (o["publicKey"] as? JSObject) ?? o
        createWith(opts, call)
    }

    private func createWith(_ o: JSObject, _ call: CAPPluginCall) {
        guard
              let challenge = Self.dec(o["challenge"] as? String),
              let user = o["user"] as? JSObject, let userID = Self.dec(user["id"] as? String) else {
            call.reject("invalid options", "invalid_argument"); return
        }
        let rp = ((o["rp"] as? JSObject)?["id"] as? String) ?? Self.defaultRP
        let name = (user["name"] as? String) ?? (user["displayName"] as? String) ?? "Inkwell"
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: rp)
        let req = provider.createCredentialRegistrationRequest(challenge: challenge, name: name, userID: userID)
        if let uv = (o["authenticatorSelection"] as? JSObject)?["userVerification"] as? String {
            req.userVerificationPreference = ASAuthorizationPublicKeyCredentialUserVerificationPreference(rawValue: uv)
        }
        if #available(iOS 17.4, *), let ex = o["excludeCredentials"] as? JSArray {
            req.excludedCredentials = ex.compactMap { Self.dec(($0 as? JSObject)?["id"] as? String) }
                .map { ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0) }
        }
        run(req, call)
    }

    @objc func get(_ call: CAPPluginCall) {
        guard let o0 = call.getObject("options") else { call.reject("no options", "invalid_argument"); return }
        let o = (o0["publicKey"] as? JSObject) ?? o0
        guard let challenge = Self.dec(o["challenge"] as? String) else {
            call.reject("invalid options", "invalid_argument"); return
        }
        let rp = (o["rpId"] as? String) ?? Self.defaultRP
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: rp)
        let req = provider.createCredentialAssertionRequest(challenge: challenge)
        if let uv = o["userVerification"] as? String {
            req.userVerificationPreference = ASAuthorizationPublicKeyCredentialUserVerificationPreference(rawValue: uv)
        }
        if let allow = o["allowCredentials"] as? JSArray {
            req.allowedCredentials = allow.compactMap { Self.dec(($0 as? JSObject)?["id"] as? String) }
                .map { ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0) }
        }
        run(req, call)
    }

    private func run(_ req: ASAuthorizationRequest, _ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let old = self.pending { old.reject("replaced by a new request", "cancelled") }
            self.pending = call
            let c = ASAuthorizationController(authorizationRequests: [req])
            c.delegate = self
            c.presentationContextProvider = self
            self.controller = c
            c.performRequests()
        }
    }

    public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        return bridge?.webView?.window ?? ASPresentationAnchor()
    }

    public func authorizationController(controller: ASAuthorizationController,
                                        didCompleteWithAuthorization authorization: ASAuthorization) {
        guard let call = pending else { return }
        pending = nil; self.controller = nil
        if let r = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration {
            var resp: JSObject = ["clientDataJSON": Self.enc(r.rawClientDataJSON), "transports": ["internal", "hybrid"]]
            if let att = r.rawAttestationObject { resp["attestationObject"] = Self.enc(att) }
            let id = Self.enc(r.credentialID)
            call.resolve(["id": id, "rawId": id, "type": "public-key", "authenticatorAttachment": "platform",
                          "clientExtensionResults": JSObject(), "response": resp])
        } else if let a = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion {
            var resp: JSObject = ["clientDataJSON": Self.enc(a.rawClientDataJSON),
                                  "authenticatorData": Self.enc(a.rawAuthenticatorData), "signature": Self.enc(a.signature)]
            if let uh = a.userID, !uh.isEmpty { resp["userHandle"] = Self.enc(uh) }
            let id = Self.enc(a.credentialID)
            call.resolve(["id": id, "rawId": id, "type": "public-key", "authenticatorAttachment": "platform",
                          "clientExtensionResults": JSObject(), "response": resp])
        } else {
            call.reject("unexpected credential", "unavailable")
        }
    }

    public func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        guard let call = pending else { return }
        pending = nil; self.controller = nil
        let code = (error as? ASAuthorizationError)?.code
        if code == .canceled {
            call.reject("passkey cancelled", "cancelled", error)
        } else {
            // e.g. the app is not yet trusted for inkwell.com.br (apple-app-site-association not fetched by iOS yet)
            let ns = error as NSError
            call.reject("\(error.localizedDescription) [\(ns.domain) \(ns.code)]", "passkey_failed", error)
        }
    }

    private static func dec(_ s: String?) -> Data? {
        guard var t = s, !t.isEmpty else { return nil }
        t = t.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while t.count % 4 != 0 { t += "=" }
        return Data(base64Encoded: t)
    }

    private static func enc(_ d: Data) -> String {
        return d.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
