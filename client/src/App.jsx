import { lazy } from 'react';
import { Route, Routes } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';

// One chunk per page (Suspense is in Layout): seller and admin code never loads for shoppers.
const Admin = lazy(() => import('./pages/Admin.jsx'));
const BecomeSeller = lazy(() => import('./pages/BecomeSeller.jsx'));
const Cart = lazy(() => import('./pages/Cart.jsx'));
const Checkout = lazy(() => import('./pages/Checkout.jsx'));
const Home = lazy(() => import('./pages/Home.jsx'));
const Login = lazy(() => import('./pages/Login.jsx'));
const NotFound = lazy(() => import('./pages/NotFound.jsx'));
const OrderDetail = lazy(() => import('./pages/OrderDetail.jsx'));
const OrderSuccess = lazy(() => import('./pages/OrderSuccess.jsx'));
const Orders = lazy(() => import('./pages/Orders.jsx'));
const Product = lazy(() => import('./pages/Product.jsx'));
const Products = lazy(() => import('./pages/Products.jsx'));
const Register = lazy(() => import('./pages/Register.jsx'));
const Seller = lazy(() => import('./pages/Seller.jsx'));
const SellerProductForm = lazy(() => import('./pages/SellerProductForm.jsx'));
const Store = lazy(() => import('./pages/Store.jsx'));

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="products" element={<Products />} />
        <Route path="products/:slug" element={<Product />} />
        <Route path="stores/:slug" element={<Store />} />
        <Route element={<ProtectedRoute />}>
          <Route path="sell" element={<BecomeSeller />} />
          <Route path="checkout" element={<Checkout />} />
          <Route path="orders" element={<Orders />} />
          <Route path="orders/:id" element={<OrderDetail />} />
          <Route path="orders/:id/success" element={<OrderSuccess />} />
        </Route>
        <Route path="cart" element={<Cart />} />
        <Route path="login" element={<Login />} />
        <Route path="register" element={<Register />} />
        <Route element={<ProtectedRoute roles={['seller']} />}>
          <Route path="seller" element={<Seller />} />
          <Route path="seller/products/new" element={<SellerProductForm />} />
          <Route path="seller/products/:id/edit" element={<SellerProductForm />} />
        </Route>
        <Route element={<ProtectedRoute roles={['admin']} />}>
          <Route path="admin" element={<Admin />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
