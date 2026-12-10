import * as service from './service.js';

export async function verify(req, res) {
  const body = req.validated.body;
  res.json(
    await service.verify({
      user: req.user,
      orderRef: body.razorpay_order_id,
      paymentRef: body.razorpay_payment_id,
      signature: body.razorpay_signature,
      req,
    }),
  );
}

export async function webhook(req, res) {
  await service.webhook({
    rawBody: req.body,
    signature: req.get('x-razorpay-signature'),
    eventId: req.get('x-razorpay-event-id'),
    req,
  });
  res.json({ received: true });
}
