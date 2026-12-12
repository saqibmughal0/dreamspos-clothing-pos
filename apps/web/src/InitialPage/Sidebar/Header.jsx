/* eslint-disable */

import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import FeatherIcon from "feather-icons-react";
import ImageWithBasePath from "../../core/img/imagewithbasebath";
import { Search } from "react-feather";
import { all_routes } from "../../Router/all_routes";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";
import { apiClient } from "../../core/apiClient";
import { resolveMediaUrl } from "../../core/utils/mediaUrl";
import { usePosStore } from "../../core/posStore";

const DEFAULT_USER_AVATAR = "/assets/img/profiles/avator1.jpg";
const Header = () => {
  const route = all_routes;
  const navigate = useNavigate();
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("user") || "null");
    } catch {
      return null;
    }
  });

  useEffect(() => {
    const handleStorage = () => {
      try {
        setCurrentUser(JSON.parse(localStorage.getItem("user") || "null"));
      } catch {
        // ignore
      }
    };
    window.addEventListener("storage", handleStorage);
    window.addEventListener("user-updated", handleStorage);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("user-updated", handleStorage);
    };
  }, []);

  const handleLogout = async (e) => {
    if (e) e.preventDefault();
    try {
      await apiClient.post("/auth/logout");
    } catch (err) {
      // ignore
    }
    localStorage.removeItem("accessToken");
    localStorage.removeItem("user");
    usePosStore.getState().resetPosContext();
    window.dispatchEvent(new Event("user-updated"));
    navigate(route.signin);
  };

  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const loadNotifications = async () => {
    try {
      const token = localStorage.getItem("accessToken");
      if (!token) return;
      const res = await apiClient.get("/inventory/notifications", { params: { limit: 15 } });
      if (res.data?.success && res.data.data) {
        setNotifications(res.data.data.items || []);
        setUnreadCount(Number(res.data.data.unreadCount || 0));
      }
    } catch {
      // silent non-blocking refresh
    }
  };

  useEffect(() => {
    loadNotifications();
    const timer = setInterval(loadNotifications, 60000);
    return () => clearInterval(timer);
  }, []);

  const handleMarkNotifRead = async (n) => {
    try {
      if (!n.isRead) {
        await apiClient.post(`/inventory/notifications/${n.id}/read`);
        setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)));
        setUnreadCount((c) => Math.max(0, c - 1));
      }
    } catch {
      // ignore
    }
    if (n.actionUrl) navigate(n.actionUrl);
  };

  const handleMarkAllRead = async (e) => {
    e.preventDefault();
    try {
      await apiClient.post("/inventory/notifications/read-all");
      setNotifications((prev) => prev.map((x) => ({ ...x, isRead: true })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  };

  const getHeaderAvatar = () => {
    return resolveMediaUrl(currentUser?.avatar, DEFAULT_USER_AVATAR);
  };
  const [toggle, SetToggle] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Global Customer Search state (company-scoped, Admin/Super Admin only)
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [activeResultIdx, setActiveResultIdx] = useState(-1);
  const searchBoxRef = useRef(null);
  const searchInputRef = useRef(null);
  const searchSeqRef = useRef(0);

  const effectiveRole =
    (currentUser?.email || "").trim().toLowerCase() === "hmsaqibmughal@gmail.com"
      ? "SUPER_ADMIN"
      : currentUser?.role;
  const canSearchCustomers =
    effectiveRole === "SUPER_ADMIN" ||
    effectiveRole === "ADMIN" ||
    effectiveRole === "STORE_MANAGER";

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (canSearchCustomers) {
          setSearchOpen(true);
          searchInputRef.current?.focus();
        }
      } else if (e.key === "Escape") {
        setSearchOpen(false);
      }
    };
    const onClickOutside = (e) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onClickOutside);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onClickOutside);
    };
  }, [canSearchCustomers]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!canSearchCustomers || !q) {
      searchSeqRef.current += 1;
      setSearchResults([]);
      setSearchError("");
      setSearchLoading(false);
      setActiveResultIdx(-1);
      return;
    }

    const seq = ++searchSeqRef.current;
    setSearchLoading(true);
    setSearchError("");

    const timer = setTimeout(async () => {
      try {
        const res = await apiClient.get("/customers", {
          params: { search: q, status: "Active", limit: 8 },
        });
        if (seq !== searchSeqRef.current) return;
        const items = res.data?.data?.items || [];
        setSearchResults(items);
        setActiveResultIdx(items.length > 0 ? 0 : -1);
      } catch (err) {
        if (seq !== searchSeqRef.current) return;
        setSearchResults([]);
        setSearchError(err?.response?.data?.message || "Failed to search customers.");
      } finally {
        if (seq === searchSeqRef.current) {
          setSearchLoading(false);
        }
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [searchQuery, canSearchCustomers]);

  const handleSelectCustomer = (customer) => {
    setSearchOpen(false);
    setSearchQuery("");
    setSearchResults([]);
    setActiveResultIdx(-1);
    navigate(
      `${route.customer}?search=${encodeURIComponent(customer.name || "")}&customerId=${encodeURIComponent(
        customer.id
      )}`
    );
  };

  const handleSearchKeyDown = (e) => {
    if (!searchOpen) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (searchResults.length > 0) {
        setActiveResultIdx((prev) => (prev + 1) % searchResults.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (searchResults.length > 0) {
        setActiveResultIdx((prev) => (prev <= 0 ? searchResults.length - 1 : prev - 1));
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (activeResultIdx >= 0 && searchResults[activeResultIdx]) {
        handleSelectCustomer(searchResults[activeResultIdx]);
      }
    } else if (e.key === "Escape") {
      setSearchOpen(false);
    }
  };
  const { t } = useTranslation();
  const isElementVisible = (element) => {
    return element.offsetWidth > 0 || element.offsetHeight > 0;
  };

  useEffect(() => {
    const handleMouseover = (e) => {
      e.stopPropagation();

      const body = document.body;
      const toggleBtn = document.getElementById("toggle_btn");

      if (
        body.classList.contains("mini-sidebar") &&
        isElementVisible(toggleBtn)
      ) {
        e.preventDefault();
      }
    };

    document.addEventListener("mouseover", handleMouseover);

    return () => {
      document.removeEventListener("mouseover", handleMouseover);
    };
  }, []);
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(
        document.fullscreenElement ||
        document.mozFullScreenElement ||
        document.webkitFullscreenElement ||
        document.msFullscreenElement
      );
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("mozfullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    document.addEventListener("msfullscreenchange", handleFullscreenChange);

    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener(
        "mozfullscreenchange",
        handleFullscreenChange
      );
      document.removeEventListener(
        "webkitfullscreenchange",
        handleFullscreenChange
      );
      document.removeEventListener(
        "msfullscreenchange",
        handleFullscreenChange
      );
    };
  }, []);
  const handlesidebar = () => {
    document.body.classList.toggle("mini-sidebar");
    SetToggle((current) => !current);
  };

  const sidebarOverlay = () => {
    document?.querySelector(".main-wrapper")?.classList?.toggle("slide-nav");
    document?.querySelector(".sidebar-overlay")?.classList?.toggle("opened");
    document?.querySelector("html")?.classList?.toggle("menu-opened");
  };

  let pathname = location.pathname;

  const exclusionArray = [
    "/reactjs/template/dream-pos/index-three",
    "/reactjs/template/dream-pos/index-one",
  ];
  if (exclusionArray.indexOf(window.location.pathname) >= 0) {
    return "";
  }

  const toggleFullscreen = (elem) => {
    elem = elem || document.documentElement;
    if (
      !document.fullscreenElement &&
      !document.mozFullScreenElement &&
      !document.webkitFullscreenElement &&
      !document.msFullscreenElement
    ) {
      if (elem.requestFullscreen) {
        elem.requestFullscreen();
      } else if (elem.msRequestFullscreen) {
        elem.msRequestFullscreen();
      } else if (elem.mozRequestFullScreen) {
        elem.mozRequestFullScreen();
      } else if (elem.webkitRequestFullscreen) {
        elem.webkitRequestFullscreen(Element.ALLOW_KEYBOARD_INPUT);
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen();
      } else if (document.msExitFullscreen) {
        document.msExitFullscreen();
      } else if (document.mozCancelFullScreen) {
        document.mozCancelFullScreen();
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    }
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
    <>
      <div className="header">
        {/* Logo */}
        <div className="main-header">
          <div
            className={`header-left
             ${toggle ? "" : "active"}
             ${expandMenus || dataLayout === 'layout-hovered' ? "expand-menu" : ""}
             `}
            onMouseLeave={expandMenu}
            onMouseOver={expandMenuOpen}
          >
            <Link to="/index" className="logo logo-normal sidebar-brand-link">
              <span className="sidebar-brand-wrap">
                <ImageWithBasePath src="assets/img/logo-sidebar-white.png" alt="M. BILAL COLLECTIONS" className="sidebar-brand-logo" />
                <span className="sidebar-brand-text">M. BILAL COLLECTIONS</span>
              </span>
            </Link>
            <Link to="/index" className="logo logo-white sidebar-brand-link">
              <span className="sidebar-brand-wrap">
                <ImageWithBasePath src="assets/img/logo-sidebar-white.png" alt="M. BILAL COLLECTIONS" className="sidebar-brand-logo" />
                <span className="sidebar-brand-text">M. BILAL COLLECTIONS</span>
              </span>
            </Link>
            <Link to="/index" className="logo-small sidebar-brand-link-small">
              <ImageWithBasePath src="assets/img/logo-sidebar-white.png" alt="M. BILAL" className="sidebar-brand-logo-small" />
            </Link>
            <Link
              id="toggle_btn"
              to="#"
              style={{
                display:
                  pathname.includes("tasks") || pathname.includes("pos")
                    ? "none"
                    : pathname.includes("compose")
                      ? "none"
                      : "",
              }}
              onClick={handlesidebar}
            >
              <FeatherIcon icon="chevrons-left" className="feather-16" />
            </Link>
          </div>
          {/* /Logo */}
          <Link
            id="mobile_btn"
            className="mobile_btn"
            to="#"
            onClick={sidebarOverlay}
          >
            <span className="bar-icon">
              <span />
              <span />
              <span />
            </span>
          </Link>
          {/* Header Menu */}
          <ul className="nav user-menu">
            {/* Search */}
            {canSearchCustomers && (
              <li className="nav-item nav-searchinputs" ref={searchBoxRef}>
                <div className="top-nav-search">
                  <Link
                    to="#"
                    className="responsive-search"
                    onClick={(e) => {
                      e.preventDefault();
                      setSearchOpen(true);
                      searchInputRef.current?.focus();
                    }}
                  >
                    <Search />
                  </Link>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (activeResultIdx >= 0 && searchResults[activeResultIdx]) {
                        handleSelectCustomer(searchResults[activeResultIdx]);
                      }
                    }}
                    className="dropdown position-relative"
                  >
                    <div className="searchinputs input-group">
                      <input
                        ref={searchInputRef}
                        type="text"
                        placeholder="Search customers..."
                        value={searchQuery}
                        onFocus={() => setSearchOpen(true)}
                        onChange={(e) => {
                          setSearchQuery(e.target.value);
                          setSearchOpen(true);
                        }}
                        onKeyDown={handleSearchKeyDown}
                        aria-label="Search customers"
                      />
                      <div className="search-addon">
                        <span>
                          <i className="ti ti-search" />
                        </span>
                      </div>
                      <span className="input-group-text">
                        <kbd className="d-flex align-items-center">
                          <img src="assets/img/icons/command.svg" alt="img" className="me-1" />K
                        </kbd>
                      </span>
                    </div>

                    {searchOpen && (
                      <div
                        className="dropdown-menu search-dropdown show"
                        style={{ display: "block", width: "100%", minWidth: 320, zIndex: 1050 }}
                      >
                        <div className="search-info mb-0">
                          {!searchQuery.trim() ? (
                            <p className="text-muted small mb-0 py-2">
                              Type a customer name, phone, or email to search…
                            </p>
                          ) : searchLoading ? (
                            <div className="d-flex align-items-center gap-2 py-2 text-muted small">
                              <span className="spinner-border spinner-border-sm text-primary" />
                              Searching customers…
                            </div>
                          ) : searchError ? (
                            <div className="text-danger small py-2">{searchError}</div>
                          ) : searchResults.length === 0 ? (
                            <p className="text-muted small mb-0 py-2">
                              No results found for &ldquo;{searchQuery.trim()}&rdquo;.
                            </p>
                          ) : (
                            <>
                              <h6>
                                <span>
                                  <i className="ti ti-users me-1" />
                                </span>
                                Customers ({searchResults.length})
                              </h6>
                              <ul className="customers list-unstyled mb-0">
                                {searchResults.map((c, idx) => (
                                  <li key={c.id}>
                                    <Link
                                      to="#"
                                      className={`d-flex align-items-center justify-content-between px-2 py-2 rounded ${
                                        idx === activeResultIdx ? "bg-light" : ""
                                      }`}
                                      onMouseEnter={() => setActiveResultIdx(idx)}
                                      onClick={(e) => {
                                        e.preventDefault();
                                        handleSelectCustomer(c);
                                      }}
                                    >
                                      <div>
                                        <div className="fw-medium text-dark">{c.name}</div>
                                        <small className="text-muted">
                                          {[c.phone, c.email].filter(Boolean).join(" • ") || "—"}
                                        </small>
                                      </div>
                                      <i className="ti ti-chevron-right text-muted" />
                                    </Link>
                                  </li>
                                ))}
                              </ul>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </form>
                </div>
              </li>
            )}
            {/* /Search */}



            <li className="nav-item dropdown link-nav">
              <Link
                to="#"
                className="btn btn-primary btn-md d-inline-flex align-items-center"
                data-bs-toggle="dropdown"
              >
                <i className="ti ti-circle-plus me-1" />
                Add New
              </Link>
              <div className="dropdown-menu dropdown-xl dropdown-menu-center">
                <div className="row g-2">
                  <div className="col-md-2">
                    <Link to={route.categorylist} className="link-item">
                      <span className="link-icon">
                        <i className="ti ti-brand-codepen" />
                      </span>
                      <p>Category</p>
                    </Link>
                  </div>
                  <div className="col-md-2">
                    <Link to={route.addproduct} className="link-item">
                      <span className="link-icon">
                        <i className="ti ti-square-plus" />
                      </span>
                      <p>Product</p>
                    </Link>
                  </div>
                  <div className="col-md-2">
                    <Link to={route.categorylist} className="link-item">
                      <span className="link-icon">
                        <i className="ti ti-shopping-bag" />
                      </span>
                      <p>Purchase</p>
                    </Link>
                  </div>
                  <div className="col-md-2">
                    <Link to={route.online} className="link-item">
                      <span className="link-icon">
                        <i className="ti ti-shopping-cart" />
                      </span>
                      <p>Sale</p>
                    </Link>
                  </div>
                  <div className="col-md-2">
                    <Link to={route.expenselist} className="link-item">
                      <span className="link-icon">
                        <i className="ti ti-file-text" />
                      </span>
                      <p>Expense</p>
                    </Link>
                  </div>
                  <div className="col-md-2">
                    <Link to={route.quotationlist} className="link-item">
                      <span className="link-icon">
                        <i className="ti ti-device-floppy" />
                      </span>
                      <p>Quotation</p>
                    </Link>
                  </div>
                  <div className="col-md-2">
                    <Link to={route.salesreturn} className="link-item">
                      <span className="link-icon">
                        <i className="ti ti-copy" />
                      </span>
                      <p>Return</p>
                    </Link>
                  </div>
                  <div className="col-md-2">
                    <Link to={route.users} className="link-item">
                      <span className="link-icon">
                        <i className="ti ti-user" />
                      </span>
                      <p>User</p>
                    </Link>
                  </div>
                  <div className="col-md-2">
                    <Link to={route.customer} className="link-item">
                      <span className="link-icon">
                        <i className="ti ti-users" />
                      </span>
                      <p>Customer</p>
                    </Link>
                  </div>
                  <div className="col-md-2">
                    <Link to={route.salesreport} className="link-item">
                      <span className="link-icon">
                        <i className="ti ti-shield" />
                      </span>
                      <p>Biller</p>
                    </Link>
                  </div>
                  <div className="col-md-2">
                    <Link to={route.suppliers} className="link-item">
                      <span className="link-icon">
                        <i className="ti ti-user-check" />
                      </span>
                      <p>Supplier</p>
                    </Link>
                  </div>
                  <div className="col-md-2">
                    <Link to={route.stocktransfer} className="link-item">
                      <span className="link-icon">
                        <i className="ti ti-truck" />
                      </span>
                      <p>Transfer</p>
                    </Link>
                  </div>
                </div>
              </div>
            </li>
            <li className="nav-item pos-nav">
              <Link
                to={route.pos}
                className="btn btn-dark btn-md d-inline-flex align-items-center"
              >
                <i className="ti ti-device-laptop me-1" />
                POS
              </Link>
            </li>




            <li className="nav-item nav-item-box">
              <Link
                to="#"
                id="btnFullscreen"
                onClick={() => toggleFullscreen()}
                className={isFullscreen ? "Exit Fullscreen" : "Go Fullscreen"}
              >
                {/* <i data-feather="maximize" /> */}
                <i className="ti ti-maximize"></i>
              </Link>
            </li>
            <li className="nav-item nav-item-box">
              <Link to={route.securitysettings}>
                {/* <i data-feather="settings" /> */}
                <i className="ti ti-settings"></i>
              </Link>
            </li>
            {/* In-App Stock Notifications Bell */}
            <li className="nav-item dropdown nav-item-box">
              <Link
                to="#"
                className="dropdown-toggle nav-link position-relative"
                data-bs-toggle="dropdown"
                onClick={() => loadNotifications()}
                title="Stock & Transfer Notifications"
              >
                <i className="ti ti-bell fs-18" />
                {unreadCount > 0 && (
                  <span
                    className="badge rounded-pill bg-danger position-absolute"
                    style={{ top: "2px", right: "2px", fontSize: "10px", padding: "2px 5px" }}
                  >
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </Link>
              <div className="dropdown-menu notifications" style={{ minWidth: "330px", maxHeight: "420px", overflowY: "auto" }}>
                <div className="topnav-dropdown-header d-flex justify-content-between align-items-center px-3 py-2 border-bottom">
                  <span className="notification-title fw-bold fs-13">
                    Stock Notifications {unreadCount > 0 ? `(${unreadCount})` : ""}
                  </span>
                  {unreadCount > 0 && (
                    <Link to="#" className="clear-noti fs-12 text-primary" onClick={handleMarkAllRead}>
                      Mark all read
                    </Link>
                  )}
                </div>
                <div className="noti-content">
                  {notifications.length === 0 ? (
                    <div className="text-center text-muted py-4 fs-12">No notifications yet.</div>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        className={`px-3 py-2 border-bottom ${!n.isRead ? "bg-light" : ""}`}
                        style={{ cursor: "pointer" }}
                        onClick={() => handleMarkNotifRead(n)}
                      >
                        <div className="d-flex justify-content-between align-items-start gap-2">
                          <strong className="fs-12 text-dark">{n.title}</strong>
                          {!n.isRead && <span className="badge bg-primary" style={{ fontSize: "9px" }}>New</span>}
                        </div>
                        <div className="fs-12 text-muted mt-1">{n.message}</div>
                        <div className="fs-11 text-muted mt-1">{new Date(n.createdAt).toLocaleString()}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </li>

            <li className="nav-item dropdown has-arrow main-drop profile-nav">
              <Link
                to="#"
                className="nav-link userset"
                data-bs-toggle="dropdown"
              >
                <span className="user-info p-0">
                  <span className="user-letter">
                    <img
                      src={getHeaderAvatar()}
                      alt="User Avatar"
                      className="img-fluid rounded-circle"
                      style={{ width: "36px", height: "36px", objectFit: "cover" }}
                      onError={(e) => {
                        e.currentTarget.src = "/assets/img/profiles/avator1.jpg";
                      }}
                    />
                  </span>
                </span>
              </Link>
              <div className="dropdown-menu menu-drop-user">
                <div className="profileset d-flex align-items-center">
                  <span className="user-img me-2">
                    <img
                      src={getHeaderAvatar()}
                      alt="User Avatar"
                      className="img-fluid rounded-circle"
                      style={{ width: "40px", height: "40px", objectFit: "cover" }}
                      onError={(e) => {
                        e.currentTarget.src = "/assets/img/profiles/avator1.jpg";
                      }}
                    />
                  </span>
                  <div>
                    <h6 className="fw-medium">{currentUser?.name || "M. BILAL Admin"}</h6>
                    <p>{currentUser?.role || "Admin"}</p>
                  </div>
                </div>
                <Link className="dropdown-item" to={route.profile}>
                  <i className="ti ti-user-circle me-2" />
                  MyProfile
                </Link>
                <Link className="dropdown-item" to={route.salesreport}>
                  <i className="ti ti-file-text me-2" />
                  Reports
                </Link>
                <Link className="dropdown-item" to={route.securitysettings}>
                  <i className="ti ti-settings-2 me-2" />
                  Settings
                </Link>
                <hr className="my-2" />
                <Link className="dropdown-item logout pb-0" to="#" onClick={handleLogout}>
                  <i className="ti ti-logout me-2" />
                  Logout
                </Link>
              </div>
            </li>

          </ul>
          {/* /Header Menu */}
          {/* Mobile Menu */}
          <div className="dropdown mobile-user-menu">
            <Link
              to="#"
              className="nav-link dropdown-toggle"
              data-bs-toggle="dropdown"
              aria-expanded="false"
            >
              <i className="fa fa-ellipsis-v" />
            </Link>
            <div className="dropdown-menu dropdown-menu-right">
              <Link className="dropdown-item" to="profile">
                My Profile
              </Link>
              <Link className="dropdown-item" to={route.securitysettings}>
                Settings
              </Link>
              <Link className="dropdown-item" to="#" onClick={handleLogout}>
                Logout
              </Link>
            </div>
          </div>
          {/* /Mobile Menu */}
        </div>

      </div>
    </>
  );
};

export default Header;
