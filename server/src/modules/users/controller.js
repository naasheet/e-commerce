import * as service from './service.js';

export async function changeRole(req, res) {
  const { params, body } = req.validated;
  const user = await service.changeRole({ actor: req.user, userId: params.id, role: body.role, req });
  res.json({ user });
}
