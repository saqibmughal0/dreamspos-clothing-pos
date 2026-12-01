import React, { useState, useEffect, useCallback } from "react";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";

function badgeClassForAccess(val) {
  const v = String(val || "").toLowerCase();
  if (v === "full access" || v === "allowed") return "bg-success";
  if (v === "no access") return "bg-danger";
  return "bg-info text-dark";
}

const RolesPermissions = () => {
  const [roles, setRoles] = useState([]);
  const [matrix, setMatrix] = useState([]);
  const [policyNote, setPolicyNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const fetchMatrix = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError("");

    try {
      const res = await apiClient.get("/users/roles/matrix");
      const data = res.data?.data;
      if (data) {
        setRoles(data.roles || []);
        setMatrix(data.matrix || []);
        setPolicyNote(data.note || "");
      }
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to load roles & permissions.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchMatrix(false);
  }, [fetchMatrix]);

  return (
    <div>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>Roles &amp; Permissions</h4>
                <h6>Backend-enforced Role-Based Access Control (SUPER_ADMIN, ADMIN, CASHIER)</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <RefreshIcon onClick={() => fetchMatrix(true)} loading={refreshing} />
              <CollapesIcon />
            </ul>
          </div>

          {error && <div className="alert alert-danger">{error}</div>}

          {!loading && !error && (
            <>
              <div className="row mb-3">
                {roles.map((r) => (
                  <div className="col-lg-4 col-md-6 d-flex" key={r.code}>
                    <div className="card flex-fill">
                      <div className="card-body">
                        <div className="d-flex justify-content-between align-items-center mb-2">
                          <h5 className="mb-0">{r.name}</h5>
                          <span className="badge bg-primary">{r.code}</span>
                        </div>
                        <p className="text-muted small mb-3">{r.description}</p>
                        <div className="d-flex justify-content-between small border-top pt-2">
                          <span>
                            Active Users: <strong>{r.usersActive}</strong> / {r.usersTotal}
                          </span>
                          <span className={r.assignableInAddUser ? "text-success" : "text-muted"}>
                            {r.assignableInAddUser ? "Assignable in Add User" : "Protected Owner Role"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {policyNote && (
                <div className="alert alert-info py-2 mb-3">
                  <strong>Security Policy:</strong> {policyNote}
                </div>
              )}

              <div className="card">
                <div className="card-header">
                  <h5 className="mb-0">Enforced Role Permissions Matrix</h5>
                </div>
                <div className="card-body p-0">
                  <div className="table-responsive">
                    <table className="table mb-0">
                      <thead className="thead-light">
                        <tr>
                          <th>Module / Permission</th>
                          <th className="text-center">SUPER_ADMIN</th>
                          <th className="text-center">ADMIN</th>
                          <th className="text-center">CASHIER</th>
                        </tr>
                      </thead>
                      <tbody>
                        {matrix.map((row) => (
                          <tr key={row.module}>
                            <td className="fw-medium">{row.module}</td>
                            <td className="text-center">
                              <span className={`badge ${badgeClassForAccess(row.SUPER_ADMIN)}`}>
                                {row.SUPER_ADMIN}
                              </span>
                            </td>
                            <td className="text-center">
                              <span className={`badge ${badgeClassForAccess(row.ADMIN)}`}>
                                {row.ADMIN}
                              </span>
                            </td>
                            <td className="text-center">
                              <span className={`badge ${badgeClassForAccess(row.CASHIER)}`}>
                                {row.CASHIER}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </>
          )}

          {loading && (
            <div className="text-center py-5">
              <div className="spinner-border text-primary" />
            </div>
          )}
        </div>
        <CommonFooter />
      </div>
    </div>
  );
};

export default RolesPermissions;
