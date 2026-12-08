export const swagger = {
  "/auth/customer/otp/send": {
    post: {
      tags: ["Auth"],
      summary: "Send customer OTP",
      requestBody: {
        required: true,
        content: { "application/json": { schema: { type: "object", required: ["phone"], properties: { countryCode: { type: "string", example: "+91" }, phone: { type: "string", pattern: "^\\d{10}$", example: "9876543210" }, deviceId: { type: "string", example: "device_123" } } } } }
      },
      responses: { 200: { description: "OTP request issued" }, 429: { description: "Rate limited" } }
    }
  },
  "/auth/customer/otp/verify": {
    post: {
      tags: ["Auth"],
      summary: "Verify customer 6-digit OTP",
      requestBody: {
        required: true,
        content: { "application/json": { schema: { type: "object", required: ["phone", "otp"], properties: { requestId: { type: "string", example: "otp_req_00000000-0000-0000-0000-000000000000" }, countryCode: { type: "string", example: "+91" }, phone: { type: "string", pattern: "^\\d{10}$", example: "9876543210" }, otp: { type: "string", pattern: "^\\d{6}$", example: "123456" }, socialToken: { type: "string", description: "From a Google / Apple sign-in that returned needsPhoneVerification; links that identity to this phone's account." } } } } }
      },
      responses: { 200: { description: "Customer session" }, 401: { description: "Invalid OTP, or the socialToken expired" }, 409: { description: "The Google / Apple identity is linked to another account" } }
    }
  },
  "/auth/customer/oauth/google": {
    post: {
      tags: ["Auth"],
      summary: "Sign in with a Google ID token",
      description: "Verifies the ID token against Google's keys (audience must be one of GOOGLE_CLIENT_IDS). Returns a customer session when the identity belongs to an account with a verified phone; otherwise { needsPhoneVerification, socialToken, expiresInSeconds, profile } — send the OTP, then pass socialToken to /auth/customer/otp/verify.",
      requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["idToken"], properties: { idToken: { type: "string" }, nonce: { type: "string", description: "Raw nonce given to Google; required when the token carries one" } } } } } },
      responses: { 200: { description: "Customer session, or phone verification required" }, 401: { description: "Invalid, expired or mismatched token" }, 409: { description: "Token already used" }, 503: { description: "Google sign-in not configured" } }
    }
  },
  "/auth/customer/oauth/apple": {
    post: {
      tags: ["Auth"],
      summary: "Sign in with an Apple identity token",
      description: "Same flow as Google; audience must be one of APPLE_CLIENT_IDS. Apple sends the user's name only on first authorization, so forward it in `name`.",
      requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["identityToken"], properties: { identityToken: { type: "string" }, nonce: { type: "string", description: "Raw nonce; the token may hold it raw (web) or SHA-256 hashed (iOS)" }, name: { oneOf: [{ type: "string" }, { type: "object", properties: { firstName: { type: "string" }, lastName: { type: "string" } } }] } } } } } },
      responses: { 200: { description: "Customer session, or phone verification required" }, 401: { description: "Invalid, expired or mismatched token" }, 409: { description: "Token already used" }, 503: { description: "Apple sign-in not configured" } }
    }
  },
  "/auth/email/otp/send": {
    post: {
      tags: ["Auth"],
      summary: "Send email verification OTP",
      requestBody: {
        required: true,
        content: { "application/json": { schema: { type: "object", required: ["email"], properties: { email: { type: "string", format: "email", example: "customer@example.com" } } } } }
      },
      responses: {
        200: { description: "Email OTP sent" },
        409: { description: "Resend cooldown active" },
        429: { description: "Rate limited" },
        502: { description: "Email delivery failed" }
      }
    }
  },
  "/auth/email/otp/resend": {
    post: {
      tags: ["Auth"],
      summary: "Resend email verification OTP",
      requestBody: {
        required: true,
        content: { "application/json": { schema: { type: "object", required: ["email"], properties: { email: { type: "string", format: "email", example: "customer@example.com" } } } } }
      },
      responses: {
        200: { description: "Email OTP resent" },
        409: { description: "Resend cooldown active" },
        429: { description: "Rate limited" },
        502: { description: "Email delivery failed" }
      }
    }
  },
  "/auth/email/otp/verify": {
    post: {
      tags: ["Auth"],
      summary: "Verify email OTP and issue JWT tokens",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["email", "otp"],
              properties: {
                email: { type: "string", format: "email", example: "customer@example.com" },
                otp: { type: "string", pattern: "^\\d{6}$", example: "123456" },
                requestId: { type: "string", example: "email_otp_00000000-0000-0000-0000-000000000000" }
              }
            }
          }
        }
      },
      responses: {
        200: { description: "Customer session" },
        401: { description: "Invalid or expired OTP" },
        409: { description: "OTP verification locked" },
        429: { description: "Rate limited" }
      }
    }
  },
  "/auth/admin/login": { post: { tags: ["Auth"], summary: "Admin login", responses: { 200: { description: "Admin session" } } } },
  "/auth/refresh": { post: { tags: ["Auth"], summary: "Refresh access token", responses: { 200: { description: "New access token" } } } },
  "/auth/logout": { post: { tags: ["Auth"], summary: "Logout and revoke refresh token", responses: { 200: { description: "Revoked" } } } }
};