import React, { useState, useEffect, useRef } from "react";
import ImageWithBasePath from "../../../core/img/imagewithbasebath";
import { Link, useNavigate } from "react-router-dom";
import { all_routes } from "../../../Router/all_routes";
import { apiClient } from "../../../core/apiClient";
import {
  validateAvatarFile,
  savePendingRegistrationAvatar,
  clearPendingRegistrationAvatar,
} from "../../../core/utils/pendingRegistrationAvatar";

const Register = () => {
  const [passwordVisibility, setPasswordVisibility] = useState({
    password: false,
    confirmPassword: false,
  });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState(null);
  const [avatarError, setAvatarError] = useState("");
  const [termsAgreed, setTermsAgreed] = useState(true);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const fileInputRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    return () => {
      if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    };
  }, [avatarPreviewUrl]);

  const handleAvatarSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarError("");
    const check = validateAvatarFile(file);
    if (!check.valid) {
      setAvatarError(check.error);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    setAvatarFile(file);
    setAvatarPreviewUrl(URL.createObjectURL(file));
  };

  const handleRemoveAvatar = () => {
    if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    setAvatarFile(null);
    setAvatarPreviewUrl(null);
    setAvatarError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const togglePasswordVisibility = (field) => {
    setPasswordVisibility((prevState) => ({
      ...prevState,
      [field]: !prevState[field],
    }));
  };

  const route = all_routes;

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");

    if (!name.trim()) {
      setErrorMsg("Please enter your name");
      return;
    }
    if (!email.trim()) {
      setErrorMsg("Please enter your email address");
      return;
    }
    if (!password) {
      setErrorMsg("Please enter a password");
      return;
    }
    if (password.length < 6) {
      setErrorMsg("Password must be at least 6 characters");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg("Passwords do not match");
      return;
    }
    if (!termsAgreed) {
      setErrorMsg("Please accept the Terms & Privacy policy");
      return;
    }

    setLoading(true);
    try {
      const res = await apiClient.post("/auth/register", {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
      });

      if (res.data?.success) {
        const normalizedEmail = email.trim().toLowerCase();
        if (avatarFile) {
          await savePendingRegistrationAvatar(normalizedEmail, avatarFile);
        } else {
          clearPendingRegistrationAvatar();
        }
        setSuccessMsg("Account created! A verification code has been sent to your email.");
        setTimeout(() => {
          navigate(`${route.emailverification}?email=${encodeURIComponent(normalizedEmail)}`);
        }, 1200);
      } else {
        setErrorMsg(res.data?.message || "Registration failed");
      }
    } catch (err) {
      const msg = err.response?.data?.message || "Registration failed. Please try again.";
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Main Wrapper */}
      <div className="main-wrapper">
        <div className="account-content">
          <div className="login-wrapper register-wrap bg-img auth-split-wrapper">
            <div className="login-content authent-content">
              <form onSubmit={handleSubmit}>
                <div className="login-userset">
                  <div className="login-logo logo-normal">
                    <ImageWithBasePath src="assets/img/logo.png" alt="img" />
                  </div>
                  <Link to={route.dashboard} className="login-logo logo-white">
                    <ImageWithBasePath src="assets/img/logo-white.png" alt="Img" />
                  </Link>
                  <div className="login-userheading text-center mb-3">
                    <h3 className="mb-0">Register</h3>
                  </div>
                  {errorMsg && (
                    <div className="alert alert-danger py-2 mb-3 fs-13">
                      {errorMsg}
                    </div>
                  )}
                  {successMsg && (
                    <div className="alert alert-success py-2 mb-3 fs-13">
                      {successMsg}
                    </div>
                  )}
                  <div className="mb-3">
                    <label className="form-label">Profile Photo (Optional)</label>
                    <div className="d-flex align-items-center gap-3">
                      <div
                        className="rounded-circle border bg-light d-flex align-items-center justify-content-center overflow-hidden flex-shrink-0"
                        style={{ width: "64px", height: "64px" }}
                      >
                        {avatarPreviewUrl ? (
                          <img
                            src={avatarPreviewUrl}
                            alt="Profile preview"
                            className="w-100 h-100 object-fit-cover"
                          />
                        ) : (
                          <i className="ti ti-user fs-24 text-muted" />
                        )}
                      </div>
                      <div className="flex-grow-1">
                        <input
                          ref={fileInputRef}
                          type="file"
                          id="register-avatar-input"
                          accept="image/jpeg,image/png,image/webp"
                          className="d-none"
                          onChange={handleAvatarSelect}
                        />
                        <div className="d-flex flex-wrap gap-2">
                          <label
                            htmlFor="register-avatar-input"
                            className="btn btn-sm btn-outline-primary mb-0"
                            style={{ cursor: "pointer" }}
                          >
                            {avatarPreviewUrl ? "Change Photo" : "Upload Photo"}
                          </label>
                          {avatarPreviewUrl && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-danger"
                              onClick={handleRemoveAvatar}
                            >
                              Remove
                            </button>
                          )}
                        </div>
                        <small className="text-muted d-block mt-1">
                          JPG, PNG, or WebP up to 2 MB. Uploaded securely after OTP verification.
                        </small>
                        {avatarError && (
                          <small className="text-danger d-block mt-1">{avatarError}</small>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="mb-3">
                    <label className="form-label">
                      Name <span className="text-danger"> *</span>
                    </label>
                    <div className="input-group">
                      <input
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="M. BILAL Owner"
                        className="form-control border-end-0"
                        required
                      />
                      <span className="input-group-text border-start-0">
                        <i className="ti ti-user" />
                      </span>
                    </div>
                  </div>
                  <div className="mb-3">
                    <label className="form-label">
                      Email <span className="text-danger"> *</span>
                    </label>
                    <div className="input-group">
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="user@mrbilal.com"
                        className="form-control border-end-0"
                        required
                      />
                      <span className="input-group-text border-start-0">
                        <i className="ti ti-mail" />
                      </span>
                    </div>
                  </div>
                  <div className="mb-3">
                    <label className="form-label">
                      Password <span className="text-danger"> *</span>
                    </label>
                    <div className="pass-group">
                      <input
                        type={passwordVisibility.password ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="******"
                        className="pass-input form-control"
                        required
                      />
                      <span
                        className={`ti toggle-password ${passwordVisibility.password ? "ti-eye" : "ti-eye-off"
                          }`}
                        onClick={() => togglePasswordVisibility("password")}
                      ></span>
                    </div>
                  </div>
                  <div className="mb-3">
                    <label className="form-label">
                      Confirm Password <span className="text-danger"> *</span>
                    </label>
                    <div className="pass-group">
                      <input
                        type={
                          passwordVisibility.confirmPassword ? "text" : "password"
                        }
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="******"
                        className="pass-input form-control"
                        required
                      />
                      <span
                        className={`ti toggle-password ${passwordVisibility.confirmPassword
                          ? "ti-eye"
                          : "ti-eye-off"
                          }`}
                        onClick={() =>
                          togglePasswordVisibility("confirmPassword")
                        }
                      ></span>
                    </div>
                  </div>
                  <div className="form-login authentication-check">
                    <div className="row">
                      <div className="col-sm-12">
                        <div className="custom-control custom-checkbox justify-content-start">
                          <label className="checkboxs ps-4 mb-0 pb-0 line-height-1">
                            <input
                              type="checkbox"
                              checked={termsAgreed}
                              onChange={(e) => setTermsAgreed(e.target.checked)}
                            />
                            <span className="checkmarks" />I agree to the{" "}
                            <Link to="#" className="text-primary">
                              Terms &amp; Privacy
                            </Link>
                          </label>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="form-login">
                    <button
                      type="submit"
                      disabled={loading}
                      className="btn btn-primary w-100"
                    >
                      {loading ? "Creating Account..." : "Sign Up"}
                    </button>
                  </div>
                  <div className="signinform">
                    <h4>
                      Already have an account ?{" "}
                      <Link to={route.signin} className="hover-a">
                        Sign In Instead
                      </Link>
                    </h4>
                  </div>
                  <div className="my-4 d-flex justify-content-center align-items-center text-center copyright-text">
                    <p className="mb-0 text-center w-100">
                      © 2026 Blank Slate Technology Pvt. Ltd. All rights reserved.
                    </p>
                  </div>
                </div>
              </form>
            </div>
            <div className="login-side-img d-none d-lg-block">
              <img
                src="/assets/img/authentication/Golden Mannequins in Embroidered Elegance.png"
                alt="M. BILAL - Golden Mannequins in Embroidered Elegance"
              />
            </div>
          </div>
        </div>
      </div>
      {/* /Main Wrapper */}
    </>
  );
};

export default Register;
