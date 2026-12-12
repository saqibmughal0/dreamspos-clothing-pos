import React, { useState } from "react";
import ImageWithBasePath from "../../../core/img/imagewithbasebath";
import { Link, useNavigate } from "react-router-dom";
import { all_routes } from "../../../Router/all_routes";
import { apiClient } from "../../../core/apiClient";
import { usePosStore } from "../../../core/posStore";

const Signin = () => {
  const [isPasswordVisible, setPasswordVisible] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const navigate = useNavigate();

  const togglePasswordVisibility = () => {
    setPasswordVisible((prevState) => !prevState);
  };
  const route = all_routes;

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    setLoading(true);
    setErrorMsg("");
    setInfoMsg("");

    const loginEmail = email.trim();
    const loginPassword = password;
    if (!loginEmail || !loginPassword) {
      setErrorMsg("Please enter your email address and password.");
      setLoading(false);
      return;
    }

    try {
      const res = await apiClient.post("/auth/login", {
        email: loginEmail,
        password: loginPassword,
      });

      if (res.data?.success && res.data.data?.accessToken) {
        const loggedInUser = res.data.data.user;
        usePosStore.getState().resetPosContext();
        localStorage.setItem("accessToken", res.data.data.accessToken);
        localStorage.setItem("user", JSON.stringify(loggedInUser));
        window.dispatchEvent(new Event("user-updated"));
        if (loggedInUser?.role === "CASHIER") {
          navigate(route.pos);
        } else {
          navigate(route.newdashboard);
        }
      } else {
        setErrorMsg(res.data?.message || "Invalid email or password");
      }
    } catch (err) {
      console.warn("Login failed:", err);
      if (err.response?.data?.requiresVerification) {
        setInfoMsg(err.response.data.message || "Please verify your email address to continue.");
        setTimeout(() => {
          navigate(`${route.emailverification}?email=${encodeURIComponent(loginEmail)}`);
        }, 1500);
        return;
      }
      const serverMessage = err.response?.data?.message;
      setErrorMsg(serverMessage || "Invalid email or password");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Main Wrapper */}
      <div className="main-wrapper">
        <div className="account-content">
          <div className="login-wrapper bg-img auth-split-wrapper">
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
                    <h3 className="mb-0">Sign In</h3>
                  </div>
                  {errorMsg && (
                    <div className="alert alert-danger py-2 mb-3 fs-13">
                      {errorMsg}
                    </div>
                  )}
                  {infoMsg && (
                    <div className="alert alert-info py-2 mb-3 fs-13">
                      {infoMsg}
                    </div>
                  )}
                  <div className="mb-3">
                    <label className="form-label">
                      Email <span className="text-danger"> *</span>
                    </label>
                    <div className="input-group">
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="admin@dreamspos.com"
                        className="form-control border-end-0"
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
                        type={isPasswordVisible ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Admin@12345"
                        className="pass-input form-control"
                      />
                      <span
                        className={`ti toggle-password ${isPasswordVisible ? "ti-eye" : "ti-eye-off"
                          }`}
                        onClick={togglePasswordVisibility}
                      ></span>
                    </div>
                  </div>
                  <div className="form-login authentication-check">
                    <div className="row">
                      <div className="col-12 d-flex align-items-center justify-content-between">
                        <div className="custom-control custom-checkbox">
                          <label className="checkboxs ps-4 mb-0 pb-0 line-height-1 fs-16 text-gray-6">
                            <input type="checkbox" className="form-control" />
                            <span className="checkmarks" />
                            Remember me
                          </label>
                        </div>
                        <div className="text-end">
                          <Link
                            className="text-orange fs-16 fw-medium"
                            to={route.forgotPassword}
                          >
                            Forgot Password?
                          </Link>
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
                      {loading ? "Signing In..." : "Sign In"}
                    </button>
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

export default Signin;
