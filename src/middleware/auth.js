function requireStaffApi(req, res, next) {
  if (!req.session || !req.session.staffUser) {
    return res.status(401).json({ error: 'Unauthorized. Please sign in as staff.' });
  }
  return next();
}

function requireStaffPage(req, res, next) {
  if (!req.session || !req.session.staffUser) {
    return res.redirect('/staff/login');
  }
  return next();
}

module.exports = {
  requireStaffApi,
  requireStaffPage
};