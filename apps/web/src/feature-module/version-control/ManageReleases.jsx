import React, { useEffect, useState, useCallback } from "react";
import { isValidSemver } from "@dreamspos/shared";
import { apiClient } from "../../core/apiClient";
import CommonFooter from "../../core/common/footer/commonFooter";
import ReleaseDetailsModal, {
  formatDateSafe,
  formatReleaseChannelLabel,
  formatReleaseTypeLabel,
  getStatusBadgeClass,
} from "./ReleaseDetailsModal";

const EMPTY_FORM = {
  versionNumber: "",
  title: "",
  releaseType: "MINOR",
  releaseDate: new Date().toISOString().slice(0, 10),
  releaseChannel: "STABLE",
  newFeatures: "",
  improvements: "",
  bugFixes: "",
  additionalNotes: "",
};

const ManageReleases = () => {
  const [releases, setReleases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [viewRelease, setViewRelease] = useState(null);

  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const loadReleases = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await apiClient.get("/version-control/releases", { params: { limit: 100 } });
      setReleases(res.data?.data?.items || []);
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load software releases.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReleases();
  }, [loadReleases]);

  const openCreate = () => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, releaseDate: new Date().toISOString().slice(0, 10) });
    setError("");
    setShowModal(true);
  };

  const openEdit = (rel) => {
    setEditingId(rel.id);
    setForm({
      versionNumber: rel.versionNumber || "",
      title: rel.title || "",
      releaseType: rel.releaseType || "MINOR",
      releaseDate: rel.releaseDate ? new Date(rel.releaseDate).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
      releaseChannel: rel.releaseChannel || "STABLE",
      newFeatures: rel.newFeatures || "",
      improvements: rel.improvements || "",
      bugFixes: rel.bugFixes || "",
      additionalNotes: rel.additionalNotes || "",
    });
    setError("");
    setShowModal(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    if (!isValidSemver(form.versionNumber)) {
      setError("Version Number must follow Semantic Versioning (e.g. 1.0.0, 1.1.0, 1.0.1).");
      return;
    }
    if (!form.title.trim() || form.title.trim().length < 3) {
      setError("Release Title is required (at least 3 characters).");
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await apiClient.put(`/version-control/releases/${editingId}`, form);
        setSuccess(`Draft release v${form.versionNumber} updated.`);
      } else {
        await apiClient.post("/version-control/releases", form);
        setSuccess(`Draft release v${form.versionNumber} created.`);
      }
      setShowModal(false);
      await loadReleases();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to save release.");
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async (rel) => {
    if (!window.confirm(`Publish release notes for ALFAPOS v${rel.versionNumber}? Users will be notified and published releases cannot be deleted.`)) {
      return;
    }
    setError("");
    setSuccess("");
    try {
      await apiClient.post(`/version-control/releases/${rel.id}/publish`);
      setSuccess(`Release notes for v${rel.versionNumber} published.`);
      await loadReleases();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to publish release.");
    }
  };

  const handleArchive = async (rel) => {
    if (!window.confirm(`Archive published release notes for v${rel.versionNumber}?`)) return;
    setError("");
    setSuccess("");
    try {
      await apiClient.post(`/version-control/releases/${rel.id}/archive`);
      setSuccess(`Release v${rel.versionNumber} archived.`);
      await loadReleases();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to archive release.");
    }
  };

  const handleDeleteDraft = async (rel) => {
    if (!window.confirm(`Permanently delete draft release v${rel.versionNumber}?`)) return;
    setError("");
    setSuccess("");
    try {
      await apiClient.delete(`/version-control/releases/${rel.id}`);
      setSuccess(`Draft release v${rel.versionNumber} deleted.`);
      await loadReleases();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to delete draft release.");
    }
  };

  return (
    <div className="page-wrapper">
      <div className="content">
        <div className="page-header d-flex align-items-center justify-content-between flex-wrap gap-2">
          <div className="page-title">
            <h4>Manage Releases</h4>
            <h6>Create, edit, publish, and archive ALFAPOS software release notes (Super Admin Only)</h6>
          </div>
          <div className="d-flex gap-2">
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={loadReleases}>
              <i className="ti ti-refresh me-1" /> Refresh
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
              <i className="ti ti-plus me-1" /> Create Release
            </button>
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 fs-13">{error}</div>}
        {success && <div className="alert alert-success py-2 fs-13">{success}</div>}

        <div className="card">
          <div className="card-body p-0">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Version</th>
                    <th>Release Title</th>
                    <th>Type</th>
                    <th>Channel</th>
                    <th>Release Date</th>
                    <th>Status</th>
                    <th>Published By</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="text-center py-4">
                        <div className="spinner-border spinner-border-sm text-primary" />
                      </td>
                    </tr>
                  ) : releases.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="text-center py-4 text-muted">
                        No software releases found. Click Create Release to prepare your first draft.
                      </td>
                    </tr>
                  ) : (
                    releases.map((rel) => (
                      <tr key={rel.id}>
                        <td className="fw-bold text-primary">v{rel.versionNumber}</td>
                        <td className="fw-medium">{rel.title}</td>
                        <td>{formatReleaseTypeLabel(rel.releaseType)}</td>
                        <td>{formatReleaseChannelLabel(rel.releaseChannel)}</td>
                        <td>{formatDateSafe(rel.releaseDate)}</td>
                        <td>
                          <span className={`badge ${getStatusBadgeClass(rel.status)}`}>{rel.status}</span>
                        </td>
                        <td>{rel.publishedByName || "—"}</td>
                        <td className="text-end">
                          <div className="d-inline-flex gap-1">
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary"
                              title="View"
                              onClick={() => setViewRelease(rel)}
                            >
                              <i className="ti ti-eye" />
                            </button>
                            {rel.status === "DRAFT" && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-primary"
                                  title="Edit Draft"
                                  onClick={() => openEdit(rel)}
                                >
                                  <i className="ti ti-edit" />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-success"
                                  title="Publish Release Notes"
                                  onClick={() => handlePublish(rel)}
                                >
                                  Publish
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-danger"
                                  title="Delete Draft"
                                  onClick={() => handleDeleteDraft(rel)}
                                >
                                  <i className="ti ti-trash" />
                                </button>
                              </>
                            )}
                            {rel.status === "PUBLISHED" && (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-warning"
                                title="Archive Published Release"
                                onClick={() => handleArchive(rel)}
                              >
                                Archive
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Create / Edit Draft Release Modal */}
      {showModal && (
        <div className="modal fade show d-block" style={{ backgroundColor: "rgba(9,13,26,0.55)", zIndex: 1070 }}>
          <div className="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title fw-bold">
                  {editingId ? "Edit Draft Release" : "Create Draft Release"}
                </h5>
                <button type="button" className="btn-close" onClick={() => setShowModal(false)} />
              </div>
              <form onSubmit={handleSave}>
                <div className="modal-body">
                  <div className="row g-3">
                    <div className="col-md-4">
                      <label className="form-label">Version Number <span className="text-danger">*</span></label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="e.g. 1.1.0"
                        value={form.versionNumber}
                        onChange={(e) => setForm({ ...form, versionNumber: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-md-8">
                      <label className="form-label">Release Title <span className="text-danger">*</span></label>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="e.g. Customer-Based Pricing & Version Control"
                        value={form.title}
                        onChange={(e) => setForm({ ...form, title: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label">Release Type</label>
                      <select
                        className="form-select"
                        value={form.releaseType}
                        onChange={(e) => setForm({ ...form, releaseType: e.target.value })}
                      >
                        <option value="MAJOR">Major Release</option>
                        <option value="MINOR">Minor Release</option>
                        <option value="PATCH">Patch / Bug Fix</option>
                      </select>
                    </div>
                    <div className="col-md-4">
                      <label className="form-label">Release Channel</label>
                      <select
                        className="form-select"
                        value={form.releaseChannel}
                        onChange={(e) => setForm({ ...form, releaseChannel: e.target.value })}
                      >
                        <option value="STABLE">Stable</option>
                        <option value="BETA">Beta</option>
                        <option value="DEVELOPMENT">Development</option>
                      </select>
                    </div>
                    <div className="col-md-4">
                      <label className="form-label">Release Date</label>
                      <input
                        type="date"
                        className="form-control"
                        value={form.releaseDate}
                        onChange={(e) => setForm({ ...form, releaseDate: e.target.value })}
                        required
                      />
                    </div>
                    <div className="col-12">
                      <label className="form-label">New Features (one per line)</label>
                      <textarea
                        rows={3}
                        className="form-control"
                        value={form.newFeatures}
                        onChange={(e) => setForm({ ...form, newFeatures: e.target.value })}
                      />
                    </div>
                    <div className="col-12">
                      <label className="form-label">Improvements (one per line)</label>
                      <textarea
                        rows={2}
                        className="form-control"
                        value={form.improvements}
                        onChange={(e) => setForm({ ...form, improvements: e.target.value })}
                      />
                    </div>
                    <div className="col-12">
                      <label className="form-label">Bug Fixes (one per line)</label>
                      <textarea
                        rows={2}
                        className="form-control"
                        value={form.bugFixes}
                        onChange={(e) => setForm({ ...form, bugFixes: e.target.value })}
                      />
                    </div>
                    <div className="col-12">
                      <label className="form-label">Additional Notes</label>
                      <textarea
                        rows={2}
                        className="form-control"
                        value={form.additionalNotes}
                        onChange={(e) => setForm({ ...form, additionalNotes: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowModal(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                    {saving ? "Saving..." : editingId ? "Update Draft" : "Save Draft"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      <CommonFooter />
      <ReleaseDetailsModal release={viewRelease} onClose={() => setViewRelease(null)} />
    </div>
  );
};

export default ManageReleases;
