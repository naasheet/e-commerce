import { Route, Routes } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import Admin from './pages/Admin.jsx';
import BecomeSeller from './pages/BecomeSeller.jsx';
import Cart from './pages/Cart.jsx';
import Checkout from './pages/Checkout.jsx';
import GroupCart from './pages/GroupCart.jsx';
import Groups from './pages/Groups.jsx';
import Home from './pages/Home.jsx';
import JoinGroup from './pages/JoinGroup.jsx';
import Login from './pages/Login.jsx';
import NotFound from './pages/NotFound.jsx';
import OrderDetail from './pages/OrderDetail.jsx';
import OrderSuccess from './pages/OrderSuccess.jsx';
import Orders from './pages/Orders.jsx';
import Product from './pages/Product.jsx';
import Products from './pages/Products.jsx';
import Register from './pages/Register.jsx';
import Seller from './pages/Seller.jsx';
import SellerProductForm from './pages/SellerProductForm.jsx';
import Store from './pages/Store.jsx';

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
          <Route path="groups" element={<Groups />} />
          <Route path="groups/:id" element={<GroupCart />} />
          <Route path="g/:token" element={<JoinGroup />} />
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
