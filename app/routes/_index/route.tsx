import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";

import { APP_NAME, PUBLIC_ROUTES } from "../../content/public-policy";

import styles from "./styles.module.css";

export const loader = async ({ url }: LoaderFunctionArgs) => {
  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return null;
};

export default function App() {
  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>{APP_NAME}</h1>
        <p className={styles.text}>
          Minimum order quantities, case packs, and volume discounts enforced in Shopify checkout.
        </p>
        <ul className={styles.list}>
          <li>
            <strong>Checkout validation.</strong> A cart line below the minimum, or not a multiple of the case pack, is blocked by Shopify checkout.
          </li>
          <li>
            <strong>Tier discounts.</strong> A qualifying line receives the highest percentage configured for its quantity.
          </li>
          <li>
            <strong>Per line.</strong> Quantity is counted on each cart line. The app does not segment buyers and does not replace Shopify B2B.
          </li>
        </ul>
        <p className={styles.text}>
          Install {APP_NAME} from the Shopify App Store. After installing, open it from Apps in your Shopify admin.
        </p>
        <p>
          <a href={PUBLIC_ROUTES.faq}>FAQ</a>
          {" · "}
          <a href={PUBLIC_ROUTES.privacy}>Privacy policy</a>
          {" · "}
          <a href={PUBLIC_ROUTES.terms}>Terms</a>
        </p>
      </div>
    </div>
  );
}
