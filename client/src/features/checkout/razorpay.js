const SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';
let loading;

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.onload = () => resolve(window.Razorpay);
    script.onerror = () => {
      loading = undefined; // allow another try
      script.remove();
      reject(new Error('Could not load the payment window. Check your connection and try again.'));
    };
    document.body.append(script);
  });
  return loading;
}

/** Opens Razorpay Checkout. Resolves with the signed payment, rejects if it is closed unpaid. */
export async function openCheckout(order) {
  const Razorpay = await loadRazorpay();
  return new Promise((resolve, reject) => {
    let failure;
    const checkout = new Razorpay({
      key: order.keyId,
      order_id: order.razorpayOrderId,
      amount: order.amountPaise,
      currency: order.currency,
      name: 'Marketplace',
      prefill: order.prefill,
      timeout: order.paymentWindowSeconds,
      handler: resolve,
      modal: {
        ondismiss: () => reject(new Error(failure ?? 'Payment was not completed. You can try again.')),
      },
    });
    checkout.on('payment.failed', (response) => {
      failure = response.error?.description;
    });
    checkout.open();
  });
}
