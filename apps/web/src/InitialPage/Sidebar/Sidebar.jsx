import React, { useState } from "react";
import Scrollbars from "react-custom-scrollbars-2";
import { Link, useLocation } from "react-router-dom";
import { SidebarData } from "../../core/json/siderbar_data";
import HorizontalSidebar from "./horizontalSidebar";
import { useTranslation } from "react-i18next";
import { all_routes } from "../../Router/all_routes";
import ImageWithBasePath from "../../core/img/imagewithbasebath";
import { ChevronsLeft } from "feather-icons-react/build/IconComponents";
import { useSelector } from "react-redux";
const Sidebar = () => {

  const route = all_routes;

  const Location = useLocation();
  const { t } = useTranslation();

  const [currentUser, setCurrentUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("user") || "null");
    } catch {
      return null;
    }
  });

  React.useEffect(() => {
    const handleStorage = () => {
      try {
        setCurrentUser(JSON.parse(localStorage.getItem("user") || "null"));
      } catch {
        // ignore
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const getSidebarAvatar = () => {
    if (!currentUser?.avatar) return "/assets/img/customer/customer15.jpg";
    if (currentUser.avatar.startsWith("http://") || currentUser.avatar.startsWith("https://")) {
      return currentUser.avatar;
    }
    const apiUrl = import.meta.env.VITE_API_URL || "";
    const backendOrigin = apiUrl.replace(/\/api\/?$/, "");
    return `${backendOrigin}${currentUser.avatar}`;
  };

  const [subOpen, setSubopen] = useState("");
  const [subsidebar, setSubsidebar] = useState("");

  const toggleSidebar = (title) => {
    if (title == subOpen) {
      setSubopen("");
    } else {
      setSubopen(title);
    }
  };

  const toggleSubsidebar = (subitem) => {
    if (subitem == subsidebar) {
      setSubsidebar("");
    } else {
      setSubsidebar(subitem);
    }
  };

    const [toggle, SetToggle] = useState(false);
  const handlesidebar = () => {
    document.body.classList.toggle("mini-sidebar");
    SetToggle((current) => !current);
  };

  const { expandMenus } = useSelector(
    (state) => state.themeSetting.expandMenus
  );
  const dataLayout = useSelector((state) => state.themeSetting.dataLayout);

  const expandMenu = () => {
    document.body.classList.remove("expand-menu");
  };
  const expandMenuOpen = () => {
    document.body.classList.add("expand-menu");
  };

  return (
    <div>
      <div className={`sidebar ${toggle ? "" : "active"} ${expandMenus || dataLayout === 'layout-hovered' ? "expand-menu" : ""}`} id="sidebar"  onMouseLeave={expandMenu}
          onMouseOver={expandMenuOpen}>
        <>
          {/* Logo */}
          <div className="sidebar-logo">
            <Link to={route.newdashboard} className="logo logo-normal sidebar-brand-link">
              <span className="sidebar-brand-wrap">
                <ImageWithBasePath src="assets/img/logo-sidebar-white.png" alt="M. BILAL COLLECTIONS" className="sidebar-brand-logo" />
                <span className="sidebar-brand-text">M. BILAL COLLECTIONS</span>
              </span>
            </Link>
            <Link to={route.newdashboard} className="logo logo-white sidebar-brand-link">
              <span className="sidebar-brand-wrap">
                <ImageWithBasePath src="assets/img/logo-sidebar-white.png" alt="M. BILAL COLLECTIONS" className="sidebar-brand-logo" />
                <span className="sidebar-brand-text">M. BILAL COLLECTIONS</span>
              </span>
            </Link>
            <Link to={route.newdashboard} className="logo-small sidebar-brand-link-small">
              <ImageWithBasePath src="assets/img/logo-sidebar-white.png" alt="M. BILAL" className="sidebar-brand-logo-small" />
            </Link>
            <Link id="toggle_btn" to="#" onClick={handlesidebar}>
              <i data-feather="chevrons-left" />
              <ChevronsLeft className="feather-16" />
            </Link>
          </div>
          {/* /Logo */}
          <div className="modern-profile p-3 pb-0">
            <div className="text-center rounded bg-light p-3 mb-4 border">
              <div className="avatar avatar-lg online mb-3">
                <img
                  src={getSidebarAvatar()}
                  alt="User Avatar"
                  className="img-fluid rounded-circle"
                  style={{ width: "64px", height: "64px", objectFit: "cover" }}
                  onError={(e) => {
                    e.currentTarget.src = "/assets/img/customer/customer15.jpg";
                  }}
                />
              </div>
              <h6 className="fs-14 fw-bold mb-1">{currentUser?.name || "M. BILAL Admin"}</h6>
              <p className="fs-12 mb-0">{currentUser?.role || "System Admin"}</p>
            </div>
            <div className="sidebar-nav mb-3">
              <ul
                className="nav nav-tabs nav-tabs-solid nav-tabs-rounded nav-justified bg-transparent"
                role="tablist"
              >
                <li className="nav-item">
                  <Link className="nav-link active border-0" to="#">
                    Menu
                  </Link>
                </li>
                <li className="nav-item">
                  <Link className="nav-link border-0" to={route.chat}>
                    Chats
                  </Link>
                </li>
                <li className="nav-item">
                  <Link className="nav-link border-0" to={route.email}>
                    Inbox
                  </Link>
                </li>
              </ul>
            </div>
          </div>
          <div className="sidebar-header p-3 pb-0 pt-2">
            <div className="text-center rounded bg-light p-2 mb-4 sidebar-profile d-flex align-items-center">
              <div className="avatar avatar-md onlin">
                <img
                  src={getSidebarAvatar()}
                  alt="User Avatar"
                  className="img-fluid rounded-circle"
                  style={{ width: "40px", height: "40px", objectFit: "cover" }}
                  onError={(e) => {
                    e.currentTarget.src = "/assets/img/customer/customer15.jpg";
                  }}
                />
              </div>
              <div className="text-start sidebar-profile-info ms-2">
                <h6 className="fs-14 fw-bold mb-1">{currentUser?.name || "M. BILAL Admin"}</h6>
                <p className="fs-12">{currentUser?.role || "System Admin"}</p>
              </div>
            </div>
            <div className="d-flex align-items-center justify-content-between menu-item mb-3">
              <div>
                <Link to={route.newdashboard} className="btn btn-sm btn-icon bg-light">
                  <i className="ti ti-layout-grid-remove" />
                </Link>
              </div>
              <div>
                <Link to={route.chat} className="btn btn-sm btn-icon bg-light">
                  <i className="ti ti-brand-hipchat" />
                </Link>
              </div>
              <div>
                <Link
                  to={route.email}
                  className="btn btn-sm btn-icon bg-light position-relative"
                >
                  <i className="ti ti-message" />
                </Link>
              </div>
              <div className="notification-item">
                <Link
                  to={route.activities}
                  className="btn btn-sm btn-icon bg-light position-relative"
                >
                  <i className="ti ti-bell" />
                  <span className="notification-status-dot" />
                </Link>
              </div>
              <div className="me-0">
                <Link
                  to={route.generalsettings}
                  className="btn btn-sm btn-icon bg-light"
                >
                  <i className="ti ti-settings" />
                </Link>
              </div>
            </div>
          </div>
        </>
        <Scrollbars>

          <div className="sidebar-inner slimscroll">
            <div id="sidebar-menu" className="sidebar-menu">
              <ul>
                {SidebarData?.filter((mainLabel) => {
                  const effectiveRole =
                    (currentUser?.email || "").trim().toLowerCase() === "hmsaqibmughal@gmail.com"
                      ? "SUPER_ADMIN"
                      : currentUser?.role;
                  const lbl = String(mainLabel?.label || "").trim().toLowerCase();
                  if (effectiveRole === "CASHIER") {
                    return lbl === "sales" || lbl === "main";
                  }
                  if (lbl === "user management" && effectiveRole !== "SUPER_ADMIN") {
                    return false;
                  }
                  return true;
                }).map((mainLabel, index) => (
                  <li className="submenu-open" key={index}>
                    <h6 className="submenu-hdr">{mainLabel?.label}</h6>
                    <ul>
                      {mainLabel?.submenuItems?.map((title, i) => {
                        let link_array = [];
                        title?.submenuItems?.map((link) => {
                          link_array.push(link?.link);
                          if (link?.submenu) {
                            link?.submenuItems?.map((item) => {
                              link_array.push(item?.link);
                            });
                          }
                          return link_array;
                        });
                        title.links = link_array;
                        const isStandaloneActive = !title?.submenu && (
                          Location.pathname === title?.link ||
                          (title?.link === "/index" && (Location.pathname === "/" || Location.pathname === "/index"))
                        );
                        return (
                          <React.Fragment key={i}>
                            {" "}
                            <li
                              className={`submenu ${isStandaloneActive
                                ? "custom-active-hassubroute-false"
                                : ""
                                }`}
                            >
                              <Link
                                to={title?.link}
                                onClick={() => title?.submenu && toggleSidebar(title?.label)}
                                className={`${title?.submenu && subOpen === title?.label ? "subdrop" : ""
                                  } ${isStandaloneActive || title?.links?.includes(Location.pathname)
                                    ? "active"
                                    : ""
                                  }`}
                              >
                                <i className={`ti ti-${title.icon} me-2`}></i>
                                <span className="custom-active-span">
                                  {t(title?.label)}
                                </span>
                                {title?.submenu && (
                                  <span className="menu-arrow" />
                                )}
                              </Link>
                              {title?.submenu && (
                              <ul
                                style={{
                                  display:
                                    subOpen === title?.label ? "block" : "none",
                                }}
                              >
                                {title?.submenuItems?.map(
                                  (item, titleIndex) => (
                                    <li
                                      className="submenu submenu-two"
                                      key={titleIndex}
                                    >
                                      <Link
                                        to={item?.link}
                                        className={`${item?.submenuItems
                                          ?.map((link) => link.link)
                                          .includes(Location.pathname) ||
                                          item?.link === Location.pathname
                                          ? "active"
                                          : ""
                                          } ${subsidebar === item?.label
                                            ? "subdrop"
                                            : ""
                                          }`}
                                        onClick={() =>
                                          toggleSubsidebar(item?.label)
                                        }
                                      >
                                        {item?.label}
                                        {item?.submenu && (
                                          <span className="menu-arrow inside-submenu" />
                                        )}
                                      </Link>
                                      <ul
                                        style={{
                                          display:
                                            subsidebar === item?.label
                                              ? "block"
                                              : "none",
                                        }}
                                      >
                                        {item?.submenuItems?.map(
                                          (items, subIndex) => (
                                            <li key={subIndex}>
                                              <Link
                                                to={items?.link}
                                                className={`${subsidebar === items?.label
                                                  ? "submenu-two subdrop"
                                                  : "submenu-two"
                                                  } ${items?.submenuItems
                                                    ?.map((link) => link.link)
                                                    .includes(
                                                      Location.pathname
                                                    ) ||
                                                    items?.link ===
                                                    Location.pathname
                                                    ? "active"
                                                    : ""
                                                  }`}
                                              >
                                                {items?.label}
                                              </Link>
                                            </li>
                                          )
                                        )}
                                      </ul>
                                    </li>
                                  )
                                )}
                              </ul>
                              )}
                            </li>
                          </React.Fragment>
                        );
                      })}
                    </ul>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Scrollbars>
      </div>
      <HorizontalSidebar />
      {/* <CollapsedSidebar /> */}
    </div>
  );
};

export default Sidebar;
