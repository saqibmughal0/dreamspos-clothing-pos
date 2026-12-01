import React, { useState, useEffect, useCallback } from "react";
import RefreshIcon from "../../core/common/tooltip-content/refresh";
import CollapesIcon from "../../core/common/tooltip-content/collapes";
import CommonFooter from "../../core/common/footer/commonFooter";
import { apiClient } from "../../core/apiClient";

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" });
}

const DeleteAccount = () => {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState({ type: "", msg: "" });
  const [reviewModal, setReviewModal] = useState(null); // { item, action }
  const [reviewNote, setReviewNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const fetchRequests = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const res = await apiClient.get("/users/delete-requests");
      setRequests(res.data?.data?.items || []);
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to load delete account requests.");
      setRequests([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchRequests(false);
  }, [fetchRequests]);

  const handleConfirmReview = async () => {
    if (!reviewModal || submitting) return;
    setSubmitting(true);
    try {
      const res = await apiClient.patch(`/users/delete-requests/${reviewModal.item.id}`, {
        action: reviewModal.action,
        reviewNote: reviewNote.trim(),
      });
      setNotice({
        type: "success",
        msg: res.data?.data?.message || "Request updated successfully.",
      });
      setReviewModal(null);
      setReviewNote("");
      fetchRequests(true);
    } catch (err) {
      setNotice({
        type: "danger",
        msg: err?.response?.data?.message || err?.message || "Failed to process request.",
      });
      setReviewModal(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <div className="page-wrapper">
        <div className="content">
          <div className="page-header">
            <div className="add-item d-flex">
              <div className="page-title">
                <h4>Delete Account Request</h4>
                <h6>Review account deletion requests (Approving safely deactivates account and preserves history)</h6>
              </div>
            </div>
            <ul className="table-top-head">
              <RefreshIcon onClick={() => fetchRequests(true)} loading={refreshing} />
              <CollapesIcon />
            </ul>
          </div>

          {notice.msg && (
            <div className={`alert alert-${notice.type} alert-dismissible fade show py-2 mb-3`}>
              {notice.msg}
              <button
                type="button"
                className="btn-close"
                onClick={() => setNotice({ type: "", msg: "" })}
                aria-label="Close"
              />
            </div>
          )}

          <div className="card">
            <div className="card-body">
              {loading && (
                <div className="text-center py-5">
                  <div className="spinner-border text-primary" />
                </div>
              )}
              {!loading && error && <div className="alert alert-danger">{error}</div>}
              {!loading && !error && requests.length === 0 && (
                <div className="text-center py-5 text-muted">
                  No account deletion requests found.
                </div>
              )}
              {!loading && !error && requests.length > 0 && (
                <div className="table-responsive">
                  <table className="table mb-0">
                    <thead className="thead-light">
                      <tr>
                        <th>Requester</th>
                        <th>Role</th>
                        <th>Reason</th>
                        <th>Requested On</th>
                        <th>Status</th>
                        <th className="text-end">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {requests.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <div className="fw-medium">{r.userName}</div>
                            <small className="text-muted">{r.userEmail}</small>
                          </td>
                          <td>
                            <span className="badge bg-secondary">{r.userRole}</span>
                          </td>
                          <td>{r.reason}</td>
                          <td>{fmtDate(r.requestedAt)}</td>
                          <td>
                            <span
                              className={`badge ${
                                r.status === "PENDING"
                                  ? "bg-warning text-dark"
                                  : r.status === "REJECTED"
                                  ? "bg-secondary"
                                  : "bg-success"
                              }`}
                            >
                              {r.status}
                            </span>
                          </td>
                          <td className="text-end">
                            {r.status === "PENDING" ? (
                              <div className="d-inline-flex gap-2">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-danger"
                                  onClick={() => {
                                    setReviewNote("");
                                    setReviewModal({ item: r, action: "APPROVE" });
                                  }}
                                >
                                  Approve &amp; Deactivate
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary"
                                  onClick={() => {
                                    setReviewNote("");
                                    setReviewModal({ item: r, action: "REJECT" });
                                  }}
                                >
                                  Reject
                                </button>
                              </div>
                            ) : (
                              <span className="text-muted small">
                                Reviewed {fmtDate(r.reviewedAt)}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
        <CommonFooter />
      </div>

      {reviewModal && (
        <div
          className="modal fade show d-block"
          style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1050 }}
          role="dialog"
        >
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">
                  {reviewModal.action === "APPROVE"
                    ? "Approve Account Deletion Request"
                    : "Reject Account Deletion Request"}
                </h5>
                <button
                  type="button"
                  className="btn-close"
                  onClick={() => setReviewModal(null)}
                  aria-label="Close"
                />
              </div>
              <div className="modal-body">
                <p className="mb-3">
                  {reviewModal.action === "APPROVE" ? (
                    <>
                      Approving will safely <strong>deactivate</strong>{" "}
                      <strong>{reviewModal.item.userName}</strong> ({reviewModal.item.userEmail})
                      and revoke all active sessions while preserving sales, inventory, and audit
                      history.
                    </>
                  ) : (
                    <>
                      Reject the account deletion request for{" "}
                      <strong>{reviewModal.item.userName}</strong>?
                    </>
                  )}
                </p>
                <label className="form-label">Review Note (optional)</label>
                <textarea
                  className="form-control"
                  rows={2}
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="Optional audit note..."
                />
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setReviewModal(null)}
                  disabled={submitting}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={`btn ${
                    reviewModal.action === "APPROVE" ? "btn-danger" : "btn-primary"
                  }`}
                  onClick={handleConfirmReview}
                  disabled={submitting}
                >
                  {submitting ? "Processing…" : "Confirm"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DeleteAccount;
