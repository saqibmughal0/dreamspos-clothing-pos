import React, { useEffect, useState } from 'react'
import { useSelector } from 'react-redux';
import ThemeSettings from '../InitialPage/themeSettings';
import { Outlet, useLocation } from 'react-router-dom';
import Header from "../InitialPage/Sidebar/Header";
import Sidebar from "../InitialPage/Sidebar/Sidebar";
import TwoColumnSidebar from '../InitialPage/Sidebar/two-column';
import HorizontalSidebar from '../InitialPage/Sidebar/horizontalSidebar';
import CommonFooter from '../core/common/footer/commonFooter';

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
        const effectiveRole =
          (user.email || "").trim().toLowerCase() === "hmsaqibmughal@gmail.com"
            ? "SUPER_ADMIN"
            : user.role;

        // CASHIER is strictly POS-only; block all admin/dashboard/report/inventory/user URLs
        if (effectiveRole === "CASHIER") {
          window.location.href = "/pos";
          return;
        }

        // User Management routes are strictly SUPER_ADMIN-only
        const superAdminOnlyPaths = [
          "/users",
          "/roles-permissions",
          "/permissions",
          "/delete-account",
        ];
        if (
          effectiveRole !== "SUPER_ADMIN" &&
          superAdminOnlyPaths.some(
            (p) => location.pathname === p || location.pathname.startsWith(`${p}/`)
          )
        ) {
          window.location.href = "/index";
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
                  <Outlet />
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