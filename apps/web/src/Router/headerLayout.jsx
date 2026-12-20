import React, { useEffect, useState } from 'react'
import { useSelector } from 'react-redux';
import ThemeSettings from '../InitialPage/themeSettings';
import { Link, Outlet, useLocation } from 'react-router-dom';
import Header from "../InitialPage/Sidebar/Header";
import Sidebar from "../InitialPage/Sidebar/Sidebar";
import TwoColumnSidebar from '../InitialPage/Sidebar/two-column';
import HorizontalSidebar from '../InitialPage/Sidebar/horizontalSidebar';
import CommonFooter from '../core/common/footer/commonFooter';
import { getEffectiveRole, isRouteAllowedForRole } from '../core/utils/rbac';

const HeaderLayouts = () => {
  const [showLoader, setShowLoader] = useState(true);
  const location = useLocation()
  const data = useSelector((state) => state.rootReducer.toggle_header);
  const dataWidth = useSelector((state) => state.themeSetting.dataWidth);
  const dataLayout = useSelector((state) => state.themeSetting.dataLayout);
  const dataSidebarAll = useSelector((state) => state.themeSetting.dataSidebarAll);
  const dataColorAll = useSelector((state) => state.themeSetting.dataColorAll);
  const dataTopBarColorAll = useSelector((state) => state.themeSetting.dataTopBarColorAll);
  const dataTopbarAll = useSelector((state) => state.themeSetting.dataTopbarAll);

  const isRouteAuthorized = (() => {
    try {
      const raw = localStorage.getItem("user");
      if (!raw) return true;
      const user = JSON.parse(raw);
      const effectiveRole = getEffectiveRole(user);
      if (!effectiveRole) return true;
      const targetPath =
        location.pathname === "/stock-adjustment" ? "/manage-stocks" : location.pathname;
      return isRouteAllowedForRole(targetPath, effectiveRole);
    } catch {
      return true;
    }
  })();

  useEffect(() => {
      // Route Guard: Ensure authenticated & verified user
      const token = localStorage.getItem("accessToken");
      if (!token) {
        window.location.href = "/signin";
        return;
      }
      try {
        const user = JSON.parse(localStorage.getItem("user") || "{}");
        if (user.email && user.emailVerified === false) {
          window.location.href = `/email-verification?email=${encodeURIComponent(user.email)}`;
          return;
        }
      } catch {
        // ignore
      }

      // Show the loader when navigating to a new route
      setShowLoader(true);

      // Hide the loader after 2 seconds
      const timeoutId = setTimeout(() => {
        setShowLoader(false);
      }, 2000);

      window.scrollTo(0, 0);
      return () => {
        clearTimeout(timeoutId); // Clear the timeout when component unmounts
      };
    
  }, [location.pathname]);
  const Preloader = () => {
    return (
      <div id="global-loader">
        <div className="whirly-loader"> </div>
      </div>
    );
  };


  return (
    <>
      <style>
        {`
     :root {
       --sidebar--rgb-picr: ${dataSidebarAll};
       --topbar--rgb-picr:${dataTopbarAll};
       --topbarcolor--rgb-picr:${dataTopBarColorAll};
       --primary-rgb-picr:${dataColorAll};
     }
   `}
      </style>

      <div className={`
      ${dataLayout === "mini" || dataLayout === 'layout-hovered' || dataWidth === 'box' ? "mini-sidebar" : ''}
      ${dataLayout === "horizontal" || dataLayout === "horizontal-single" || dataLayout === "horizontal-overlay" || dataLayout === "horizontal-box" ? 'menu-horizontal' : ''}
     ${dataWidth === 'box' ? 'layout-box-mode' : ''} 
   
     
     `}>
        <>
            <>
              {showLoader && <Preloader />}
              <div className={`main-wrapper d-flex flex-column min-vh-100 ${data ? "header-collapse" : ""}`}>
                {/* <Loader /> */}
                <Header />
                <Sidebar />
                <TwoColumnSidebar />
                <HorizontalSidebar />
                <div className="flex-grow-1">
                  {isRouteAuthorized ? (
                    <Outlet />
                  ) : (
                    <div className="page-wrapper">
                      <div className="content d-flex align-items-center justify-content-center" style={{ minHeight: "65vh" }}>
                        <div className="card border-0 shadow-sm text-center p-4" style={{ maxWidth: 480, width: "100%" }}>
                          <div className="mb-3">
                            <span className="rounded-circle d-inline-flex align-items-center justify-content-center bg-danger-transparent" style={{ width: 64, height: 64 }}>
                              <i className="ti ti-lock-access fs-32 text-danger" />
                            </span>
                          </div>
                          <h3 className="fw-bold text-gray-9 mb-2">403 — Access Denied</h3>
                          <p className="text-muted mb-4">
                            You do not have permission to access this module. If you believe this is an error, please contact your administrator.
                          </p>
                          <div>
                            <Link to="/index" className="btn btn-primary">
                              <i className="ti ti-arrow-left me-1" /> Back to Dashboard
                            </Link>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                <div className="page-wrapper pt-0">
                  <CommonFooter isGlobalLayout />
                </div>
                {location.pathname.includes('layout') ? <></> : <ThemeSettings />}

              </div>
            </> 



        </>

      </div>

    </>
  )
}

export default HeaderLayouts