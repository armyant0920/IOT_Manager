using Csharp_MVC_WebSite.DBTool;
using Csharp_MVC_WebSite.EF;
using Csharp_MVC_WebSite.Models;
using System;
using System.Collections.Generic;
using System.Configuration;
using System.Data;
using System.Drawing;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Web;

namespace Csharp_MVC_WebSite.Service
{
    public class MemberService
    {
        private SqlDbHelper _dbHelper;
        private projectEntities _dbcontext;

        public MemberService()
        {

            if (_dbHelper == null) {

                string connstr = ConfigurationManager.AppSettings["connectString"];
                    _dbHelper = new SqlDbHelper(connstr);
            }
            if (_dbcontext == null) { 
                _dbcontext = new projectEntities();
            }

        }

        public Models.MemberBean LoginValid(string account,string pwd) {

            
            Dictionary<string, string> dict = new Dictionary<string, string>();
            dict.Add("account", account);
            string sql = "select memberid,account,password,email,birth,gender,name,level from memberbean where account = @account";
            DataTable dt = _dbHelper.getDataTable(sql, dict);
            if (dt == null || dt.Rows.Count <= 0) {
                throw new Exception("account not exist");
            }

            DataRow row = dt.Rows[0];
            string innerpwd = row["password"].ToString();

            if (!EncryptMD5(pwd).Equals(innerpwd))
            {
                throw new Exception("passwordd invalid");

            }

            Models.MemberBean member = new Models.MemberBean();
            member.SetValueFromDataRow( row);

            return member;
        }

        public async Task<List<Models.MemberBean>> getMemberList() {
            string sql = "select * from memberbean";
            DataTable dt = await _dbHelper.getDataTableAsync(sql);
            List<Models.MemberBean> list = new List<Models.MemberBean>();
            foreach(DataRow dr in dt.Rows) { 
                var member = new Models.MemberBean();
                member.SetValueFromDataRow(dr);
                list.Add(member);
            }
            return list;
             //return await _dbHelper.getDataTableAsync(sql);
                
        
        }

     


        public static string EncryptMD5(string input)
        {

            using (var cryptoMD5 = System.Security.Cryptography.MD5.Create())
            {
                var bytes = Encoding.UTF8.GetBytes(input);
                //取得雜湊值位元組陣列
                var hash = cryptoMD5.ComputeHash(bytes);

                //取得 MD5
                var md5 = BitConverter.ToString(hash)
                  .Replace("-", String.Empty)
                  .ToLower();

                return md5;
            }
        }



    }
}