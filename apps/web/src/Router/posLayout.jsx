import React, { useEffect } from 'react'
import PosHeader from '../feature-module/pos/posHeader'
import { Outlet } from 'react-router-dom'
import ThemeSettings from '../InitialPage/themeSettings'
import { getEffectiveRole, isRouteAllowedForRole } from '../core/utils/rbac'

const PosLayout = () => {
  const role = getEffectiveRole();
  const allowed = isRouteAllowedForRole("/pos", role);

  useEffect(() => {
    const token = localStorage.getItem("accessToken");
    if (!token) {
      window.location.href = "/signin";
      return;
    }
    if (!allowed) {
      window.location.href = "/index";
    }
  }, [allowed]);

  if (!allowed) {
    return null;
  }

  return (
    <>
        <PosHeader />
        <Outlet />
        <ThemeSettings />
    </>
  )
}

export default PosLayout