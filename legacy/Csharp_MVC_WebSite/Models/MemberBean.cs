using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.Data;
using System.Drawing;
using System.Linq;
using System.Reflection;
using System.Web;

namespace Csharp_MVC_WebSite.Models
{
    public class MemberBean:BaseModel
    {

        public int memberid { get; set; }
        public string account {  get; set; }
        public string name { get; set; }
        [EmailAddress]
        public string email { get; set; }
        [Timestamp] 
        public DateTime birth {  get; set; }
        [CustomValidateAttribute("男","女","male","female")]
        public string gender { get; set; }
        [Range(1,int.MaxValue,ErrorMessage ="ID必須為大於0的正整數")]
        public int iconid { get; set; }

        public int level { get; set; }



     


        public MemberBean() { }

        public MemberBean(DataRow row) { 
            
        
        }

        public Dictionary<string, string> getDict() {
            PropertyInfo[] properties = this.GetType().GetProperties();
            Dictionary<string, string> dict = new Dictionary<string, string>();
            foreach (PropertyInfo property in properties)
            {
                string propertyName = property.Name;
                string propertyValue = (string)property.GetValue(this, null);
                if (propertyValue == null)
                    propertyValue = string.Empty;


                dict.Add(propertyName, propertyValue);
            }
            return dict;

        }


        [AttributeUsage(AttributeTargets.Property)]
        public class CustomValidateAttribute : Attribute { 
            public string[] AllowValues { get; set; }

            public CustomValidateAttribute(params string[] allowed) { 
                AllowValues = allowed;
            
            }

           
        
        }
        


    }
}