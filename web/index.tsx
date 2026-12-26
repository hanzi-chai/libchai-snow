/// <reference types="vite/client" />
/// <reference types="vite-plugin-pages/client-react" />
import "./index.css";
import { Suspense } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import routes from "~react-pages";

routes.unshift({ path: "/", element: <Navigate to="/feihua" replace /> });

const root = document.getElementById("app");
if (root)
	createRoot(root).render(
		<Suspense fallback="正在加载…">
			<RouterProvider router={createBrowserRouter(routes)} />
		</Suspense>,
	);
